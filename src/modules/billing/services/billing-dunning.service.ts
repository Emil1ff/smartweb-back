import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BillingInvoiceStatus,
  NotificationType,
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

/**
 * Billing overdue / dunning automation.
 *
 * Triggers:
 * 1) Interval poll (default every 1h) via BILLING_DUNNING_INTERVAL_MS.
 *    Set BILLING_DUNNING_ENABLED=false to disable the background loop.
 * 2) Root-only HTTP: POST /:lang/platform/billing/dunning/run
 *
 * Behavior:
 * - Finds ACTIVE/TRIALING subscriptions with unpaid OPEN invoices past dueAt
 *   (or past currentPeriodEnd when dueAt is null).
 * - Sets subscription status to PAST_DUE.
 * - Creates an in-app platform notification for workspace OWNER members.
 * - Emails owners when their email notification preference allows it.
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
          `Billing dunning marked ${result.marked} subscription(s) PAST_DUE; notified ${result.notified} owner(s).`,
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
    notified: number;
    emailsSent: number;
  }> {
    if (this.running) return { marked: 0, notified: 0, emailsSent: 0 };
    this.running = true;
    try {
      const now = new Date();
      const candidates = await this.prisma.workspaceSubscription.findMany({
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
      });

      if (!candidates.length) {
        return { marked: 0, notified: 0, emailsSent: 0 };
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
      let notified = 0;
      let emailsSent = 0;

      for (const subscription of candidates) {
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

      return { marked, notified, emailsSent };
    } finally {
      this.running = false;
    }
  }
}
