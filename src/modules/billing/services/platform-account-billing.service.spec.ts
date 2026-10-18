import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PaymentProviderMode, PaymentTransactionStatus } from '@prisma/client';
import { PlatformAccountBillingService } from '@/modules/billing/services/platform-account-billing.service';

describe('PlatformAccountBillingService simulated checkout gate', () => {
  const billingAccount = {
    id: 'billing-account-id',
    type: 'PERSONAL',
    name: 'user-id personal',
  };
  const plan = {
    id: 'plan-id',
    code: 'PRO',
    name: 'Pro',
    interval: 'MONTHLY' as const,
    amountMinor: 2500,
    currency: 'AZN',
    entitlements: {
      workspaces: { max: 10 },
      team_members: { max: 25 },
      storage_mb: { max: 10240 },
    },
  };
  const provider = {
    id: 'provider-id',
    key: 'MANUAL',
    displayName: 'Manual test provider',
    mode: PaymentProviderMode.TEST,
  };
  const subscription = { id: 'subscription-id' };
  const payment = {
    id: 'payment-id',
    billingAccountId: billingAccount.id,
    initiatedByUserId: 'user-id',
    status: PaymentTransactionStatus.SUCCEEDED,
    simulated: true,
    plan,
    provider,
    subscription,
  };
  const subscriptionUpsert = jest.fn();
  const paymentCreate = jest.fn();
  const overviewSubscriptionFindUnique = jest.fn();
  const overviewPaymentFindMany = jest.fn();
  const transactionClient = {
    $queryRaw: jest.fn(),
    platformAccountPayment: {
      findUnique: jest.fn(),
      create: paymentCreate,
    },
    billingPlan: { findFirst: jest.fn() },
    platformPaymentProvider: { findFirst: jest.fn() },
    platformAccountSubscription: {
      findUnique: overviewSubscriptionFindUnique,
      upsert: subscriptionUpsert,
    },
    auditLog: { create: jest.fn() },
    outboxEvent: { create: jest.fn() },
  };
  const prisma = {
    $transaction: jest.fn(
      (callback: (client: typeof transactionClient) => Promise<unknown>) =>
        callback(transactionClient),
    ),
    platformAccountPayment: { findMany: overviewPaymentFindMany },
  };
  const context = { get: jest.fn(() => ({ ip: '127.0.0.1' })) };
  const accounts = {
    requirePersonal: jest.fn(),
    lock: jest.fn().mockResolvedValue(undefined),
  };
  const entitlements = {
    lockBillingAccount: jest.fn().mockResolvedValue(undefined),
    assertBillingAccountPlanChange: jest.fn().mockResolvedValue(undefined),
    resolveBillingAccount: jest.fn(),
  };
  let configuration: Record<string, string>;
  const config = {
    get: jest.fn((key: string, fallback: string) =>
      configuration[key] === undefined ? fallback : configuration[key],
    ),
  };
  const actor = { id: 'user-id', isRoot: false } as never;
  const checkout = {
    planCode: 'PRO',
    providerKey: 'MANUAL',
    idempotencyKey: 'checkout-idempotency-key',
  };
  const service = new PlatformAccountBillingService(
    prisma as never,
    context as never,
    config as never,
    accounts as never,
    entitlements as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    configuration = {
      NODE_ENV: 'test',
      PLATFORM_ACCOUNT_SIMULATED_CHECKOUT_ENABLED: 'false',
    };
    accounts.requirePersonal.mockResolvedValue(billingAccount);
    accounts.lock.mockResolvedValue(undefined);
    transactionClient.platformAccountPayment.findUnique.mockResolvedValue(null);
    transactionClient.billingPlan.findFirst.mockResolvedValue(plan);
    transactionClient.platformPaymentProvider.findFirst.mockResolvedValue(
      provider,
    );
    subscriptionUpsert.mockResolvedValue(subscription);
    paymentCreate.mockResolvedValue(payment);
    overviewSubscriptionFindUnique.mockResolvedValue({
      ...subscription,
      billingAccountId: billingAccount.id,
      plan,
    });
    entitlements.resolveBillingAccount.mockResolvedValue({
      billingAccount,
      plan,
      subscription: { ...subscription, plan },
      entitlements: plan.entitlements,
    });
  });

  it('provisions a missing FREE subscription with a race-safe upsert', async () => {
    const freePlan = {
      ...plan,
      code: 'FREE',
      entitlements: { workspaceLimit: 1 },
    };
    const freeSubscription = {
      id: 'free-subscription-id',
      billingAccountId: billingAccount.id,
      plan: freePlan,
    };
    overviewSubscriptionFindUnique.mockResolvedValue(null);
    transactionClient.billingPlan.findFirst.mockResolvedValue(freePlan);
    subscriptionUpsert.mockResolvedValue(freeSubscription);
    overviewPaymentFindMany.mockResolvedValue([]);
    entitlements.resolveBillingAccount.mockResolvedValue({
      billingAccount,
      plan: freePlan,
      subscription: freeSubscription,
      entitlements: freePlan.entitlements,
    });

    const result = await service.overview('en', actor);

    expect(accounts.lock).toHaveBeenCalledWith(
      transactionClient,
      billingAccount.id,
    );
    expect(subscriptionUpsert).toHaveBeenCalledWith({
      where: { billingAccountId: billingAccount.id },
      update: {},
      // Jest asymmetric matchers are intentionally untyped.
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      create: expect.objectContaining({
        billingAccountId: billingAccount.id,
        planId: freePlan.id,
        status: 'ACTIVE',
      }),
      include: { plan: true },
    });
    expect(result.data).toMatchObject({
      billingAccount: { id: billingAccount.id },
      subscription: freeSubscription,
      effectivePlan: freePlan,
      storedSubscription: freeSubscription,
      payments: [],
    });
  });

  it('reports expired stored PRO as effective FREE, matching runtime enforcement', async () => {
    const expired = {
      ...subscription,
      billingAccountId: billingAccount.id,
      status: 'ACTIVE',
      currentPeriodEnd: new Date('2026-01-01T00:00:00.000Z'),
      plan,
    };
    const freePlan = {
      ...plan,
      id: 'free-plan-id',
      code: 'FREE',
      entitlements: {
        workspaces: { max: 1 },
        team_members: { max: 2 },
        storage_mb: { max: 250 },
      },
    };
    overviewSubscriptionFindUnique.mockResolvedValue(expired);
    overviewPaymentFindMany.mockResolvedValue([]);
    entitlements.resolveBillingAccount.mockResolvedValue({
      billingAccount,
      plan: freePlan,
      subscription: null,
      entitlements: freePlan.entitlements,
    });

    const result = await service.overview('en', actor);

    expect(result.data).toMatchObject({
      subscription: null,
      effectivePlan: freePlan,
      entitlements: freePlan.entitlements,
      storedSubscription: expired,
    });
  });

  it('blocks TEST checkout by default before changing a subscription', async () => {
    await expect(
      service.checkout('en', actor, checkout),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(service.checkout('en', actor, checkout)).rejects.toMatchObject(
      {
        response: { code: 'SIMULATED_PLATFORM_CHECKOUT_DISABLED' },
      },
    );
    expect(subscriptionUpsert).not.toHaveBeenCalled();
    expect(paymentCreate).not.toHaveBeenCalled();
  });

  it('allows TEST checkout only when explicitly enabled outside production', async () => {
    configuration.PLATFORM_ACCOUNT_SIMULATED_CHECKOUT_ENABLED = 'true';

    const result = await service.checkout('az', actor, checkout);

    expect(subscriptionUpsert).toHaveBeenCalledTimes(1);
    expect(entitlements.lockBillingAccount).toHaveBeenCalledWith(
      transactionClient,
      billingAccount.id,
    );
    expect(entitlements.assertBillingAccountPlanChange).toHaveBeenCalledWith(
      transactionClient,
      billingAccount.id,
      plan,
    );
    expect(
      entitlements.lockBillingAccount.mock.invocationCallOrder[0],
    ).toBeLessThan(
      entitlements.assertBillingAccountPlanChange.mock.invocationCallOrder[0],
    );
    expect(subscriptionUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { billingAccountId: billingAccount.id },
      }),
    );
    expect(paymentCreate).toHaveBeenCalledTimes(1);
    expect(paymentCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        // Jest asymmetric matchers are intentionally untyped.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          billingAccountId: billingAccount.id,
          initiatedByUserId: 'user-id',
        }),
      }),
    );
    expect(result.data).toMatchObject({
      simulated: true,
      returnReady: true,
    });
  });

  it('blocks TEST checkout in production even if validation is bypassed', async () => {
    configuration.NODE_ENV = 'production';
    configuration.PLATFORM_ACCOUNT_SIMULATED_CHECKOUT_ENABLED = 'true';

    await expect(service.checkout('en', actor, checkout)).rejects.toMatchObject(
      {
        response: { code: 'SIMULATED_PLATFORM_CHECKOUT_DISABLED' },
      },
    );
    expect(subscriptionUpsert).not.toHaveBeenCalled();
  });

  it('blocks a usage-incompatible downgrade before subscription/payment writes', async () => {
    configuration.PLATFORM_ACCOUNT_SIMULATED_CHECKOUT_ENABLED = 'true';
    entitlements.assertBillingAccountPlanChange.mockRejectedValueOnce(
      new ConflictException({
        code: 'BILLING_PLAN_DOWNGRADE_USAGE_CONFLICT',
        checks: { violations: [{ key: 'workspaces.max' }] },
      }),
    );

    await expect(service.checkout('en', actor, checkout)).rejects.toMatchObject(
      {
        response: { code: 'BILLING_PLAN_DOWNGRADE_USAGE_CONFLICT' },
      },
    );
    expect(subscriptionUpsert).not.toHaveBeenCalled();
    expect(paymentCreate).not.toHaveBeenCalled();
    expect(transactionClient.auditLog.create).not.toHaveBeenCalled();
    expect(transactionClient.outboxEvent.create).not.toHaveBeenCalled();
  });

  it('rejects reuse of an idempotency key with a different request', async () => {
    transactionClient.platformAccountPayment.findUnique.mockResolvedValue({
      ...payment,
      plan: { ...plan, code: 'TEAM' },
    });

    await expect(
      service.checkout('en', actor, checkout),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(service.checkout('en', actor, checkout)).rejects.toMatchObject(
      {
        response: { code: 'BILLING_IDEMPOTENCY_REQUEST_MISMATCH' },
      },
    );
    expect(subscriptionUpsert).not.toHaveBeenCalled();
  });
});
