import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BillingInvoiceStatus,
  WorkspaceMemberRole,
  WorkspaceSubscriptionStatus,
} from '@prisma/client';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';
import { NotificationsService } from '@/modules/notifications/services/notifications.service';
import { renderNotificationTemplate } from '@/modules/notifications/templates/notification-templates';
import { PlatformBillingAccountService } from '@/modules/billing/services/platform-billing-account.service';

/**
 * Billing overdue / dunning automation.
 *
 * Triggers:
 * 1) Interval poll (default every 1h) via BILLING_DUNNING_INTERVAL_MS.
 *    Set BILLING_DUNNING_ENABLED=false to disable the background loop.
 * 2) Root-only HTTP: POST /:lang/platform/billing/dunning/run
 *
 * Behavior:
 * - Finds legacy workspace subscriptions with unpaid OPEN invoices past dueAt
 *   (or past currentPeriodEnd when dueAt is null).
 * - Finds authoritative PlatformAccountSubscription rows past currentPeriodEnd.
 * - Sets subscription status to PAST_DUE.
 * - Notifies legacy workspace owners or the platform billing-account owner.
 */
@Injectable()
export class BillingDunningService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BillingDunningService.name);
  private readonly intervalMs: number;
  private readonly enabled: boolean;
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly accounts: PlatformBillingAccountService,
    config: ConfigService,
  ) {
    this.intervalMs = Number(
      config.get<string>('BILLING_DUNNING_INTERVAL_MS', '3600000'),
    );
    this.enabled =
      config.get<string>('BILLING_DUNNING_ENABLED', 'true') !== 'false';
  }

  onModuleInit(): void {
    if (!this.enabled) {
      this.logger.log('Billing dunning interval disabled.');
      return;
    }
    const startup = setTimeout(() => void this.runSafely(), 30_000);
    startup.unref();
    this.timer = setInterval(() => void this.runSafely(), this.intervalMs);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Root admin callable entry — see class comment for selection rules. */
  async run(lang: string, actor: AuthenticatedUser) {
    const result = await this.runOnce(actor.id);
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'billing.dunning.ran',
      data: result,
    });
  }

  private async runSafely(): Promise<void> {
    try {
      const result = await this.runOnce();
      if (result.marked > 0) {
        this.logger.log(
          `Billing dunning marked ${result.marked} subscription(s) PAST_DUE (${result.accountMarked} account, ${result.legacyMarked} legacy); notified ${result.notified} owner(s).`,
        );
      }
    } catch (error) {
      this.logger.warn(
        `Billing dunning failed: ${error instanceof Error ? error.message : 'unknown'}`,
      );
    }
  }

  async runOnce(actorId?: string): Promise<{
    marked: number;
    accountMarked: number;
    legacyMarked: number;
    notified: number;
    emailsSent: number;
  }> {
    if (this.running)
      return {
        marked: 0,
        accountMarked: 0,
        legacyMarked: 0,
        notified: 0,
        emailsSent: 0,
      };
    this.running = true;
    try {
      const now = new Date();
      const [legacyCandidates, accountCandidates] = await Promise.all([
        this.prisma.workspaceSubscription.findMany({
          where: {
            status: {
              in: [
                WorkspaceSubscriptionStatus.ACTIVE,
                WorkspaceSubscriptionStatus.TRIALING,
              ],
            },
            OR: [
              {
                invoices: {
                  some: {
                    status: BillingInvoiceStatus.OPEN,
                    dueAt: { lt: now },
                  },
                },
              },
              {
                currentPeriodEnd: { lt: now },
                invoices: {
                  some: {
                    status: BillingInvoiceStatus.OPEN,
                    dueAt: null,
                  },
                },
              },
            ],
          },
          select: {
            id: true,
            workspaceId: true,
            workspace: {
              select: {
                name: true,
                memberships: {
                  where: {
                    role: WorkspaceMemberRole.OWNER,
                    isActive: true,
                  },
                  select: { userId: true },
                },
              },
            },
          },
        }),
        this.prisma.platformAccountSubscription.findMany({
          where: {
            status: {
              in: [
                WorkspaceSubscriptionStatus.ACTIVE,
                WorkspaceSubscriptionStatus.TRIALING,
              ],
            },
            currentPeriodEnd: { lt: now },
          },
          select: {
            id: true,
            billingAccountId: true,
            billingAccount: {
              select: { name: true, ownerUserId: true },
            },
          },
        }),
      ]);

      if (!legacyCandidates.length && !accountCandidates.length) {
        return {
          marked: 0,
          accountMarked: 0,
          legacyMarked: 0,
          notified: 0,
          emailsSent: 0,
        };
      }

      const root = await this.prisma.user.findFirst({
        where: {
          deletedAt: null,
          isActive: true,
          roles: { some: { role: { isRoot: true, isActive: true } } },
        },
        select: { id: true },
      });

      let marked = 0;
      let accountMarked = 0;
      let legacyMarked = 0;
      let notified = 0;
      let emailsSent = 0;

      for (const subscription of legacyCandidates) {
        const updated = await this.prisma.workspaceSubscription.updateMany({
          where: {
            id: subscription.id,
            status: {
              in: [
                WorkspaceSubscriptionStatus.ACTIVE,
                WorkspaceSubscriptionStatus.TRIALING,
              ],
            },
          },
          data: { status: WorkspaceSubscriptionStatus.PAST_DUE },
        });
        if (!updated.count) continue;
        marked += 1;
        legacyMarked += 1;

        const ownerIds = [
          ...new Set(subscription.workspace.memberships.map((m) => m.userId)),
        ];
        if (!ownerIds.length) continue;

        const createdBy = actorId ?? root?.id ?? ownerIds[0];
        const rendered = renderNotificationTemplate('BILLING_OVERDUE', {
          workspaceName: subscription.workspace.name,
        });
        try {
          const result = await this.notifications.createForUsers({
            createdBy,
            userIds: ownerIds,
            type: rendered.type,
            title: rendered.title,
            message: rendered.message,
            actionUrl: rendered.actionUrl,
            marketing: rendered.marketing,
            sendEmail: true,
          });
          notified += result.recipientCount;
          emailsSent += result.emailSent;
        } catch (error) {
          this.logger.warn(
            `Failed to notify owners for subscription ${subscription.id}: ${
              error instanceof Error ? error.message : 'unknown'
            }`,
          );
        }
      }

      for (const subscription of accountCandidates) {
        const transitionActorId =
          actorId ??
          root?.id ??
          subscription.billingAccount.ownerUserId ??
          null;
        const transition = await this.prisma.$transaction(async (tx) => {
          await this.accounts.lock(tx, subscription.billingAccountId);
          const current = await tx.platformAccountSubscription.findUnique({
            where: { id: subscription.id },
            select: { status: true, currentPeriodEnd: true },
          });
          if (
            !current ||
            (current.status !== WorkspaceSubscriptionStatus.ACTIVE &&
              current.status !== WorkspaceSubscriptionStatus.TRIALING) ||
            !current.currentPeriodEnd ||
            current.currentPeriodEnd >= now
          )
            return { count: 0 };
          const updated = await tx.platformAccountSubscription.updateMany({
            where: {
              id: subscription.id,
              status: current.status,
              currentPeriodEnd: { lt: now },
            },
            data: { status: WorkspaceSubscriptionStatus.PAST_DUE },
          });
          if (updated.count !== 1) return updated;
          await Promise.all([
            tx.auditLog.create({
              data: {
                userId: transitionActorId,
                action: 'PLATFORM_ACCOUNT_SUBSCRIPTION_PAST_DUE',
                resource: 'PlatformAccountSubscription',
                resourceId: subscription.id,
                oldValue: {
                  status: current.status,
                  currentPeriodEnd: current.currentPeriodEnd.toISOString(),
                },
                newValue: {
                  status: WorkspaceSubscriptionStatus.PAST_DUE,
                  billingAccountId: subscription.billingAccountId,
                  reason: 'CURRENT_PERIOD_EXPIRED',
                },
                status: 'SUCCESS',
              },
            }),
            tx.outboxEvent.create({
              data: {
                eventType: 'platform.account_subscription.past_due.v1',
                aggregateType: 'PlatformAccountSubscription',
                aggregateId: subscription.id,
                payload: {
                  billingAccountId: subscription.billingAccountId,
                  previousStatus: current.status,
                  status: WorkspaceSubscriptionStatus.PAST_DUE,
                  reason: 'CURRENT_PERIOD_EXPIRED',
                },
              },
            }),
          ]);
          return updated;
        });
        if (!transition.count) continue;
        marked += 1;
        accountMarked += 1;

        const ownerId = subscription.billingAccount.ownerUserId;
        if (!ownerId) continue;
        const createdBy = actorId ?? root?.id ?? ownerId;
        const rendered = renderNotificationTemplate('BILLING_OVERDUE', {
          workspaceName: subscription.billingAccount.name,
        });
        try {
          const result = await this.notifications.createForUsers({
            createdBy,
            userIds: [ownerId],
            type: rendered.type,
            title: rendered.title,
            message: rendered.message,
            actionUrl: '/studio/plans',
            marketing: rendered.marketing,
            sendEmail: true,
          });
          notified += result.recipientCount;
          emailsSent += result.emailSent;
        } catch (error) {
          this.logger.warn(
            `Failed to notify owner for account subscription ${subscription.id}: ${
              error instanceof Error ? error.message : 'unknown'
            }`,
          );
        }
      }

      return {
        marked,
        accountMarked,
        legacyMarked,
        notified,
        emailsSent,
      };
    } finally {
      this.running = false;
    }
  }
}
