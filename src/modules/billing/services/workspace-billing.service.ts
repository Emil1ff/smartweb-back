import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  BillingInvoiceStatus,
  BillingPlanStatus,
  PaymentProviderStatus,
  PaymentTransactionStatus,
  WorkspaceMemberRole,
  WorkspaceSubscriptionStatus,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  CancelWorkspaceSubscriptionDto,
  StartWorkspaceSubscriptionDto,
} from '@/modules/billing/dto/billing.dto';
import { CredentialVaultService } from '@/modules/billing/services/credential-vault.service';
import { PaymentProviderRegistryService } from '@/modules/billing/services/payment-provider-registry.service';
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
    private readonly registry: PaymentProviderRegistryService,
    private readonly vault: CredentialVaultService,
  ) {}

  async overview(lang: string, actor: AuthenticatedUser, workspaceId: string) {
    await this.policy.require(lang, actor, workspaceId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
    const [effective, invoices, transactions] = await Promise.all([
      this.entitlements.resolve(workspaceId),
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
      subscription: effective.subscription,
      effectivePlan: effective.plan,
      entitlements: effective.entitlements,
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
    const existingTransaction = await this.prisma.paymentTransaction.findUnique(
      {
        where: { idempotencyKey: dto.idempotencyKey },
        include: { invoice: { include: { plan: true } }, provider: true },
      },
    );
    if (existingTransaction) {
      if (existingTransaction.workspaceId !== workspaceId)
        throw new ConflictException({
          code: 'PAYMENT_IDEMPOTENCY_KEY_REUSED',
          message: 'This idempotency key belongs to another workspace.',
        });
      return this.success(lang, 'billing.checkout.existing', {
        transaction: existingTransaction,
      });
    }
    const [plan, provider] = await Promise.all([
      this.prisma.billingPlan.findFirst({
        where: {
          code: dto.planCode.toUpperCase(),
          status: BillingPlanStatus.ACTIVE,
          isPublic: true,
        },
      }),
      this.prisma.platformPaymentProvider.findFirst({
        where: {
          key: dto.providerKey.toUpperCase(),
          status: PaymentProviderStatus.ACTIVE,
        },
      }),
    ]);
    if (!plan) this.missing('BILLING_PLAN_NOT_AVAILABLE');
    if (!provider) this.missing('PAYMENT_PROVIDER_NOT_AVAILABLE');
    const adapter = this.registry.get(provider.key);
    if (!adapter)
      throw new UnprocessableEntityException({
        code: 'PAYMENT_PROVIDER_ADAPTER_MISSING',
        message: 'The configured provider has no installed execution adapter.',
      });
    const credentials = this.vault.decrypt(provider.key, provider);
    const prepared = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`${workspaceId}:billing`})) IS NULL AS locked`;
      const currentSubscription = await tx.workspaceSubscription.findUnique({
        where: { workspaceId },
      });
      const subscription =
        currentSubscription ??
        (await tx.workspaceSubscription.create({
          data: {
            workspaceId,
            planId: plan.id,
            providerId: provider.id,
            status: WorkspaceSubscriptionStatus.INCOMPLETE,
          },
        }));
      const invoiceId = randomUUID();
      const transactionId = randomUUID();
      const invoice = await tx.billingInvoice.create({
        data: {
          id: invoiceId,
          workspaceId,
          subscriptionId: subscription.id,
          planId: plan.id,
          providerId: provider.id,
          number: this.invoiceNumber(invoiceId),
          status: BillingInvoiceStatus.OPEN,
          currency: plan.currency,
          subtotalMinor: plan.amountMinor,
          totalMinor: plan.amountMinor,
          description: `${plan.name} workspace subscription`,
        },
      });
      const transaction = await tx.paymentTransaction.create({
        data: {
          id: transactionId,
          workspaceId,
          invoiceId: invoice.id,
          providerId: provider.id,
          idempotencyKey: dto.idempotencyKey,
          status: PaymentTransactionStatus.PENDING,
          amountMinor: plan.amountMinor,
          currency: plan.currency,
        },
      });
      return { subscription, invoice, transaction };
    });

    try {
      const checkout = await adapter.createCheckout({
        workspaceId,
        invoiceId: prepared.invoice.id,
        transactionId: prepared.transaction.id,
        amountMinor: plan.amountMinor,
        currency: plan.currency,
        description: `${plan.name} workspace subscription`,
        idempotencyKey: dto.idempotencyKey,
        publicConfig: (provider.publicConfig ?? {}) as Record<string, unknown>,
        credentials,
      });
      const result = await this.applyCheckout(
        workspaceId,
        prepared,
        plan,
        provider.id,
        checkout,
      );
      return this.success(lang, 'billing.checkout.created', result);
    } catch (error) {
      await this.prisma.paymentTransaction.update({
        where: { id: prepared.transaction.id },
        data: {
          status: PaymentTransactionStatus.FAILED,
          lastErrorCode: error instanceof Error ? error.name : 'PROVIDER_ERROR',
          version: { increment: 1 },
        },
      });
      throw error;
    }
  }

  async cancel(
    lang: string,
    actor: AuthenticatedUser,
    workspaceId: string,
    dto: CancelWorkspaceSubscriptionDto,
  ) {
    await this.policy.require(lang, actor, workspaceId, [
      WorkspaceMemberRole.OWNER,
    ]);
    const current = await this.prisma.workspaceSubscription.findUnique({
      where: { workspaceId },
    });
    if (!current) this.missing('WORKSPACE_SUBSCRIPTION_NOT_FOUND');
    if (current.version !== dto.version)
      throw new ConflictException({
        code: 'WORKSPACE_SUBSCRIPTION_VERSION_CONFLICT',
        message: 'Subscription changed after the client loaded it.',
      });
    const subscription = await this.prisma.workspaceSubscription.update({
      where: { id: current.id },
      data: dto.atPeriodEnd
        ? { cancelAtPeriodEnd: true, version: { increment: 1 } }
        : {
            status: WorkspaceSubscriptionStatus.CANCELED,
            cancelAtPeriodEnd: false,
            currentPeriodEnd: new Date(),
            version: { increment: 1 },
          },
    });
    await this.prisma.outboxEvent.create({
      data: {
        eventType: 'platform.billing.subscription_cancelled.v1',
        aggregateType: 'WorkspaceSubscription',
        aggregateId: subscription.id,
        payload: {
          workspaceId,
          actorId: actor.id,
          atPeriodEnd: dto.atPeriodEnd,
          status: subscription.status,
        },
      },
    });
    return this.success(lang, 'billing.subscription.cancelled', {
      subscription,
    });
  }

  private async applyCheckout(
    workspaceId: string,
    prepared: {
      subscription: { id: string };
      invoice: { id: string };
      transaction: { id: string };
    },
    plan: { id: string; interval: 'MONTHLY' | 'YEARLY'; trialDays: number },
    providerId: string,
    checkout: {
      status: 'PENDING' | 'REQUIRES_ACTION' | 'SUCCEEDED';
      externalPaymentId?: string;
      checkoutUrl?: string;
      instructions?: Record<string, unknown>;
    },
  ) {
    const status = PaymentTransactionStatus[checkout.status];
    const now = new Date();
    const succeeded = status === PaymentTransactionStatus.SUCCEEDED;
    const trialing = plan.trialDays > 0 && succeeded;
    const periodStart = succeeded ? now : null;
    const periodEnd = succeeded
      ? trialing
        ? new Date(now.getTime() + plan.trialDays * 86_400_000)
        : this.periodEnd(now, plan.interval)
      : null;
    const result = await this.prisma.$transaction(async (tx) => {
      const transaction = await tx.paymentTransaction.update({
        where: { id: prepared.transaction.id },
        data: {
          status,
          externalPaymentId: checkout.externalPaymentId,
          checkoutUrl: checkout.checkoutUrl,
          succeededAt: succeeded ? now : null,
          version: { increment: 1 },
        },
      });
      const invoice = await tx.billingInvoice.update({
        where: { id: prepared.invoice.id },
        data: succeeded
          ? { status: BillingInvoiceStatus.PAID, paidAt: now }
          : { hostedUrl: checkout.checkoutUrl },
      });
      const subscription = succeeded
        ? await tx.workspaceSubscription.update({
            where: { id: prepared.subscription.id },
            data: {
              planId: plan.id,
              providerId,
              status: trialing
                ? WorkspaceSubscriptionStatus.TRIALING
                : WorkspaceSubscriptionStatus.ACTIVE,
              currentPeriodStart: periodStart,
              currentPeriodEnd: periodEnd,
              trialEndsAt: trialing ? periodEnd : null,
              cancelAtPeriodEnd: false,
              version: { increment: 1 },
            },
          })
        : await tx.workspaceSubscription.findUniqueOrThrow({
            where: { workspaceId },
          });
      await tx.outboxEvent.create({
        data: {
          eventType: succeeded
            ? 'platform.billing.subscription_activated.v1'
            : 'platform.billing.checkout_created.v1',
          aggregateType: 'WorkspaceSubscription',
          aggregateId: subscription.id,
          payload: {
            workspaceId,
            planId: plan.id,
            transactionId: transaction.id,
            status: transaction.status,
          },
        },
      });
      return { transaction, invoice, subscription };
    });
    return { ...result, checkout: { instructions: checkout.instructions } };
  }

  private invoiceNumber(id: string) {
    return `SW-${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-${id.slice(0, 8).toUpperCase()}`;
  }

  private periodEnd(start: Date, interval: 'MONTHLY' | 'YEARLY') {
    const end = new Date(start);
    if (interval === 'YEARLY') end.setUTCFullYear(end.getUTCFullYear() + 1);
    else end.setUTCMonth(end.getUTCMonth() + 1);
    return end;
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
