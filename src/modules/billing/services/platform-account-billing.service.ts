import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BillingPlanStatus,
  PaymentProviderMode,
  PaymentProviderStatus,
  PaymentTransactionStatus,
  WorkspaceSubscriptionStatus,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '@/database/prisma.service';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import type { StartPlatformAccountCheckoutDto } from '@/modules/billing/dto/billing.dto';
import { PlatformBillingAccountService } from '@/modules/billing/services/platform-billing-account.service';
import { WorkspaceEntitlementService } from '@/modules/billing/services/workspace-entitlement.service';

@Injectable()
export class PlatformAccountBillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly context: RequestContextService,
    private readonly config: ConfigService,
    private readonly accounts: PlatformBillingAccountService,
    private readonly entitlements: WorkspaceEntitlementService,
  ) {}

  async overview(lang: string, actor: AuthenticatedUser) {
    const account = await this.accounts.requirePersonal(actor.id);
    const storedSubscription = await this.ensureSubscription(account.id);
    const effective = await this.entitlements.resolveBillingAccount(
      account.id,
      account,
    );
    const payments = await this.prisma.platformAccountPayment.findMany({
      where: { billingAccountId: account.id },
      include: {
        plan: true,
        provider: { select: { key: true, displayName: true, mode: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: 25,
    });
    return this.response(lang, 'billing.account.overview.retrieved', {
      billingAccount: {
        id: account.id,
        type: account.type,
        name: account.name,
      },
      subscription: effective.subscription,
      effectivePlan: effective.plan,
      entitlements: effective.entitlements,
      storedSubscription,
      payments,
    });
  }

  async checkout(
    lang: string,
    actor: AuthenticatedUser,
    dto: StartPlatformAccountCheckoutDto,
  ) {
    const account = await this.accounts.requirePersonal(actor.id);
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`${account.id}:platform-account-checkout`})) IS NULL AS locked`;
      await this.entitlements.lockBillingAccount(tx, account.id);
      const existing = await tx.platformAccountPayment.findUnique({
        where: { idempotencyKey: dto.idempotencyKey },
        include: { plan: true, provider: true, subscription: true },
      });
      if (existing) {
        if (existing.billingAccountId !== account.id)
          throw new ConflictException({
            code: 'BILLING_IDEMPOTENCY_KEY_CONFLICT',
            message: 'This idempotency key belongs to another checkout.',
          });
        if (
          existing.plan.code !== dto.planCode ||
          existing.provider.key !== dto.providerKey
        )
          throw new ConflictException({
            code: 'BILLING_IDEMPOTENCY_REQUEST_MISMATCH',
            message:
              'This idempotency key was already used for a different plan or provider.',
          });
        return { payment: existing, existing: true };
      }

      const [plan, provider] = await Promise.all([
        tx.billingPlan.findFirst({
          where: {
            code: dto.planCode,
            status: BillingPlanStatus.ACTIVE,
            isPublic: true,
          },
        }),
        tx.platformPaymentProvider.findFirst({
          where: {
            key: dto.providerKey,
            status: PaymentProviderStatus.ACTIVE,
          },
        }),
      ]);
      if (!plan)
        throw new NotFoundException({
          code: 'BILLING_PLAN_NOT_FOUND',
          message: 'Selected SmartWeb plan was not found.',
        });
      if (!provider)
        throw new NotFoundException({
          code: 'PAYMENT_PROVIDER_NOT_FOUND',
          message: 'Selected payment provider was not found.',
        });
      if (provider.mode !== PaymentProviderMode.TEST)
        throw new UnprocessableEntityException({
          code: 'LIVE_PLATFORM_CHECKOUT_NOT_CONFIGURED',
          message:
            'Live checkout is not configured yet. Root must activate a provider with real credentials.',
        });
      this.assertSimulatedCheckoutEnabled();
      await this.entitlements.assertBillingAccountPlanChange(
        tx,
        account.id,
        plan,
      );

      const now = new Date();
      const periodEnd = this.periodEnd(now, plan.interval);
      const subscription = await tx.platformAccountSubscription.upsert({
        where: { billingAccountId: account.id },
        create: {
          billingAccountId: account.id,
          planId: plan.id,
          status: WorkspaceSubscriptionStatus.ACTIVE,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
        },
        update: {
          planId: plan.id,
          status: WorkspaceSubscriptionStatus.ACTIVE,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          cancelAtPeriodEnd: false,
          version: { increment: 1 },
        },
      });
      const payment = await tx.platformAccountPayment.create({
        data: {
          billingAccountId: account.id,
          initiatedByUserId: actor.id,
          subscriptionId: subscription.id,
          planId: plan.id,
          providerId: provider.id,
          idempotencyKey: dto.idempotencyKey,
          externalPaymentId: `sim_${randomUUID()}`,
          status: PaymentTransactionStatus.SUCCEEDED,
          amountMinor: plan.amountMinor,
          currency: plan.currency,
          simulated: true,
          succeededAt: now,
        },
        include: { plan: true, provider: true, subscription: true },
      });
      await Promise.all([
        tx.auditLog.create({
          data: {
            userId: actor.id,
            action: 'PLATFORM_ACCOUNT_PLAN_CHANGED',
            resource: 'PlatformAccountSubscription',
            resourceId: subscription.id,
            newValue: {
              billingAccountId: account.id,
              planCode: plan.code,
              simulated: true,
              providerKey: provider.key,
            },
            ipAddress: this.context.get()?.ip,
            status: 'SUCCESS',
          },
        }),
        tx.outboxEvent.create({
          data: {
            eventType: 'platform.account_subscription.activated.v1',
            aggregateType: 'PlatformAccountSubscription',
            aggregateId: subscription.id,
            payload: {
              billingAccountId: account.id,
              userId: actor.id,
              planCode: plan.code,
              paymentId: payment.id,
              simulated: true,
            },
          },
        }),
      ]);
      return { payment, existing: false };
    });

    return this.response(
      lang,
      result.existing
        ? 'billing.account.checkout.existing'
        : 'billing.account.checkout.completed',
      {
        payment: result.payment,
        simulated: result.payment.simulated,
        returnReady:
          result.payment.status === PaymentTransactionStatus.SUCCEEDED,
      },
    );
  }

  private async ensureSubscription(billingAccountId: string) {
    return this.prisma.$transaction(async (tx) => {
      await this.accounts.lock(tx, billingAccountId);
      const current = await tx.platformAccountSubscription.findUnique({
        where: { billingAccountId },
        include: { plan: true },
      });
      if (current) return current;
      const free = await tx.billingPlan.findFirst({
        where: { code: 'FREE', status: BillingPlanStatus.ACTIVE },
      });
      if (!free)
        throw new NotFoundException({
          code: 'FREE_PLAN_NOT_CONFIGURED',
          message: 'The SmartWeb FREE plan is not configured.',
        });
      return tx.platformAccountSubscription.upsert({
        where: { billingAccountId },
        update: {},
        create: {
          billingAccountId,
          planId: free.id,
          status: WorkspaceSubscriptionStatus.ACTIVE,
          currentPeriodStart: new Date(),
        },
        include: { plan: true },
      });
    });
  }

  private periodEnd(start: Date, interval: 'MONTHLY' | 'YEARLY') {
    const end = new Date(start);
    if (interval === 'YEARLY') end.setUTCFullYear(end.getUTCFullYear() + 1);
    else end.setUTCMonth(end.getUTCMonth() + 1);
    return end;
  }

  private assertSimulatedCheckoutEnabled(): void {
    const environment = this.config.get<string>('NODE_ENV', 'development');
    const configured = this.config.get<string | boolean>(
      'PLATFORM_ACCOUNT_SIMULATED_CHECKOUT_ENABLED',
      'false',
    );
    const enabled = configured === true || configured === 'true';
    if (environment === 'production' || !enabled)
      throw new UnprocessableEntityException({
        code: 'SIMULATED_PLATFORM_CHECKOUT_DISABLED',
        message:
          'Simulated account checkout is disabled. Configure a live payment provider for production billing.',
      });
  }

  private response(
    lang: string,
    messageKey:
      | 'billing.account.overview.retrieved'
      | 'billing.account.checkout.existing'
      | 'billing.account.checkout.completed',
    data: Record<string, unknown>,
  ) {
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey,
      data,
      service: 'billing-service',
      domain: 'platform-account-billing',
    });
  }
}
