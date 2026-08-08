import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  BillingPlanStatus,
  PaymentProviderMode,
  PaymentProviderStatus,
  PaymentTransactionStatus,
  Prisma,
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

@Injectable()
export class PlatformAccountBillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly context: RequestContextService,
  ) {}

  async overview(lang: string, actor: AuthenticatedUser) {
    const subscription = await this.ensureSubscription(actor.id);
    const payments = await this.prisma.platformAccountPayment.findMany({
      where: { userId: actor.id },
      include: {
        plan: true,
        provider: { select: { key: true, displayName: true, mode: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: 25,
    });
    return this.response(lang, 'billing.account.overview.retrieved', {
      subscription,
      entitlements: subscription.plan.entitlements,
      payments,
    });
  }

  async checkout(
    lang: string,
    actor: AuthenticatedUser,
    dto: StartPlatformAccountCheckoutDto,
  ) {
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`${actor.id}:platform-account-checkout`})) IS NULL AS locked`;
      const existing = await tx.platformAccountPayment.findUnique({
        where: { idempotencyKey: dto.idempotencyKey },
        include: { plan: true, provider: true, subscription: true },
      });
      if (existing) {
        if (existing.userId !== actor.id)
          throw new ConflictException({
            code: 'BILLING_IDEMPOTENCY_KEY_CONFLICT',
            message: 'This idempotency key belongs to another checkout.',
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

      const now = new Date();
      const periodEnd = this.periodEnd(now, plan.interval);
      const subscription = await tx.platformAccountSubscription.upsert({
        where: { userId: actor.id },
        create: {
          userId: actor.id,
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
          userId: actor.id,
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

  private async ensureSubscription(userId: string) {
    const current = await this.prisma.platformAccountSubscription.findUnique({
      where: { userId },
      include: { plan: true },
    });
    if (current) return current;
    const free = await this.prisma.billingPlan.findFirst({
      where: { code: 'FREE', status: BillingPlanStatus.ACTIVE },
    });
    if (!free)
      throw new NotFoundException({
        code: 'FREE_PLAN_NOT_CONFIGURED',
        message: 'The SmartWeb FREE plan is not configured.',
      });
    return this.prisma.platformAccountSubscription.create({
      data: {
        userId,
        planId: free.id,
        status: WorkspaceSubscriptionStatus.ACTIVE,
        currentPeriodStart: new Date(),
      },
      include: { plan: true },
    });
  }

  private periodEnd(start: Date, interval: 'MONTHLY' | 'YEARLY') {
    const end = new Date(start);
    if (interval === 'YEARLY') end.setUTCFullYear(end.getUTCFullYear() + 1);
    else end.setUTCMonth(end.getUTCMonth() + 1);
    return end;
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
