import {
  ConflictException,
  GoneException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  WorkspaceMemberRole,
  WorkspaceSubscriptionStatus,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  CancelWorkspaceSubscriptionDto,
  StartWorkspaceSubscriptionDto,
} from '@/modules/billing/dto/billing.dto';
import { WorkspaceEntitlementService } from '@/modules/billing/services/workspace-entitlement.service';
import { WorkspacePolicyService } from '@/modules/workspaces/services/workspace-policy.service';
import {
  buildLocalizedResponse,
  resolveLanguage,
  type TranslationKey,
} from '@/common/i18n/translations';

@Injectable()
export class WorkspaceBillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: WorkspacePolicyService,
    private readonly entitlements: WorkspaceEntitlementService,
  ) {}

  async overview(lang: string, actor: AuthenticatedUser, workspaceId: string) {
    await this.policy.require(lang, actor, workspaceId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
    const [effective, legacySubscription, invoices, transactions] =
      await Promise.all([
        this.entitlements.resolve(workspaceId),
        this.prisma.workspaceSubscription.findUnique({
          where: { workspaceId },
          include: {
            plan: true,
            provider: { select: { key: true, displayName: true } },
          },
        }),
        this.prisma.billingInvoice.findMany({
          where: { workspaceId },
          include: {
            plan: true,
            provider: { select: { key: true, displayName: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 25,
        }),
        this.prisma.paymentTransaction.findMany({
          where: { workspaceId },
          include: { provider: { select: { key: true, displayName: true } } },
          orderBy: { createdAt: 'desc' },
          take: 25,
        }),
      ]);
    return this.success(lang, 'billing.workspace.overview.retrieved', {
      billingAuthority: 'PLATFORM_ACCOUNT',
      subscription: effective.subscription,
      effectivePlan: effective.plan,
      entitlements: effective.entitlements,
      legacySubscription,
      legacySubscriptionPolicy: {
        entitlementBearing: false,
        policy: 'ENTITLEMENT_NEUTRAL_RECONCILE_THEN_CANCEL',
        cancelPath: `/${resolveLanguage(lang)}/workspaces/${workspaceId}/billing/cancel`,
      },
      replacement: {
        checkoutPath: `/${resolveLanguage(lang)}/billing/me/checkout`,
        uiPath: '/studio/plans',
      },
      invoices,
      transactions,
    });
  }

  async subscribe(
    lang: string,
    actor: AuthenticatedUser,
    workspaceId: string,
    dto: StartWorkspaceSubscriptionDto,
  ) {
    await this.policy.require(lang, actor, workspaceId, [
      WorkspaceMemberRole.OWNER,
    ]);
    void dto;
    this.legacyCheckoutDeprecated();
  }

  async cancel(
    lang: string,
    actor: AuthenticatedUser,
    workspaceId: string,
    dto: CancelWorkspaceSubscriptionDto,
  ) {
    const { workspace } = await this.policy.require(lang, actor, workspaceId, [
      WorkspaceMemberRole.OWNER,
    ]);
    const result = await this.prisma.$transaction(async (tx) => {
      await this.entitlements.lockBillingAccount(
        tx,
        workspace.billingAccountId,
      );
      const workspaceRows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "Workspace"
        WHERE "id" = ${workspaceId}::uuid AND "deletedAt" IS NULL
        FOR UPDATE
      `;
      if (!workspaceRows.length)
        throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND' });
      const subscriptionRows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "WorkspaceSubscription"
        WHERE "workspaceId" = ${workspaceId}::uuid
        FOR UPDATE
      `;
      if (!subscriptionRows.length)
        this.missing('WORKSPACE_SUBSCRIPTION_NOT_FOUND');
      const current = await tx.workspaceSubscription.findUnique({
        where: { workspaceId },
      });
      if (!current) this.missing('WORKSPACE_SUBSCRIPTION_NOT_FOUND');
      if (current.version !== dto.version)
        throw new ConflictException({
          code: 'WORKSPACE_SUBSCRIPTION_VERSION_CONFLICT',
          message: 'Subscription changed after the client loaded it.',
        });
      const cancelAtPeriodEnd =
        dto.atPeriodEnd &&
        (current.status === WorkspaceSubscriptionStatus.ACTIVE ||
          current.status === WorkspaceSubscriptionStatus.TRIALING);
      const update = await tx.workspaceSubscription.updateMany({
        where: {
          id: current.id,
          workspaceId,
          version: dto.version,
        },
        data: cancelAtPeriodEnd
          ? { cancelAtPeriodEnd: true, version: { increment: 1 } }
          : {
              status: WorkspaceSubscriptionStatus.CANCELED,
              cancelAtPeriodEnd: false,
              currentPeriodEnd: new Date(),
              version: { increment: 1 },
            },
      });
      if (update.count !== 1)
        throw new ConflictException({
          code: 'WORKSPACE_SUBSCRIPTION_VERSION_CONFLICT',
          message: 'Subscription changed after the client loaded it.',
        });
      const subscription = await tx.workspaceSubscription.findUniqueOrThrow({
        where: { id: current.id },
      });
      const reconciliation = {
        billingAuthority: 'PLATFORM_ACCOUNT',
        entitlementBearing: false,
        action: cancelAtPeriodEnd
          ? 'CANCEL_AT_PERIOD_END'
          : 'CANCELED_IMMEDIATELY',
      };
      await Promise.all([
        tx.auditLog.create({
          data: {
            userId: actor.id,
            workspaceId,
            action: cancelAtPeriodEnd
              ? 'LEGACY_WORKSPACE_SUBSCRIPTION_CANCELLATION_SCHEDULED'
              : 'LEGACY_WORKSPACE_SUBSCRIPTION_CANCELED',
            resource: 'WorkspaceSubscription',
            resourceId: subscription.id,
            oldValue: {
              status: current.status,
              cancelAtPeriodEnd: current.cancelAtPeriodEnd,
              version: current.version,
            },
            newValue: {
              status: subscription.status,
              cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
              requestedAtPeriodEnd: dto.atPeriodEnd,
              ...reconciliation,
            },
            status: 'SUCCESS',
          },
        }),
        tx.outboxEvent.create({
          data: {
            eventType: cancelAtPeriodEnd
              ? 'platform.billing.subscription_cancellation_scheduled.v1'
              : 'platform.billing.subscription_cancelled.v1',
            aggregateType: 'WorkspaceSubscription',
            aggregateId: subscription.id,
            payload: {
              workspaceId,
              actorId: actor.id,
              requestedAtPeriodEnd: dto.atPeriodEnd,
              atPeriodEnd: cancelAtPeriodEnd,
              status: subscription.status,
              billingAuthority: 'PLATFORM_ACCOUNT',
              entitlementBearing: false,
            },
          },
        }),
      ]);
      return { subscription, reconciliation };
    });
    return this.success(lang, 'billing.subscription.cancelled', {
      subscription: result.subscription,
      reconciliation: result.reconciliation,
    });
  }

  private legacyCheckoutDeprecated(): never {
    throw new GoneException({
      code: 'LEGACY_WORKSPACE_CHECKOUT_DEPRECATED',
      message:
        'Workspace checkout no longer grants SmartWeb entitlements. Use account billing instead.',
      checks: {
        billingAuthority: 'PLATFORM_ACCOUNT',
        replacement: {
          method: 'POST',
          path: '/:lang/billing/me/checkout',
          uiPath: '/studio/plans',
        },
        legacySubscriptionPolicy: 'ENTITLEMENT_NEUTRAL_RECONCILE_THEN_CANCEL',
      },
    });
  }

  private missing(code: string): never {
    throw new NotFoundException({
      code,
      message: 'Billing resource was not found.',
    });
  }

  private success(
    lang: string,
    key: TranslationKey,
    data?: Record<string, unknown>,
  ) {
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: key,
      data,
      service: 'billing-service',
      domain: 'workspace-billing',
    });
  }
}
