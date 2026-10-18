import { GoneException } from '@nestjs/common';
import { WorkspaceSubscriptionStatus } from '@prisma/client';
import { WorkspaceBillingService } from '@/modules/billing/services/workspace-billing.service';

describe('WorkspaceBillingService legacy checkout boundary', () => {
  const workspaceId = '10000000-0000-4000-8000-000000000001';
  const actor = { id: '20000000-0000-4000-8000-000000000001' } as never;

  function harness(
    status: WorkspaceSubscriptionStatus = WorkspaceSubscriptionStatus.INCOMPLETE,
  ) {
    const current = {
      id: '30000000-0000-4000-8000-000000000001',
      workspaceId,
      status,
      cancelAtPeriodEnd: false,
      version: 4,
    };
    let updated = current;
    const tx = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ id: workspaceId }])
        .mockResolvedValueOnce([{ id: current.id }]),
      workspaceSubscription: {
        findUnique: jest.fn().mockResolvedValue(current),
        updateMany: jest
          .fn()
          .mockImplementation(({ data }: { data: Record<string, unknown> }) => {
            updated = {
              ...current,
              ...data,
              status:
                typeof data.status === 'string' ? data.status : current.status,
              cancelAtPeriodEnd:
                typeof data.cancelAtPeriodEnd === 'boolean'
                  ? data.cancelAtPeriodEnd
                  : current.cancelAtPeriodEnd,
              version: 5,
            } as typeof current;
            return Promise.resolve({ count: 1 });
          }),
        findUniqueOrThrow: jest.fn().mockImplementation(() => updated),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
      outboxEvent: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      workspaceSubscription: {
        findUnique: jest.fn().mockResolvedValue(current),
      },
      billingInvoice: { findMany: jest.fn().mockResolvedValue([]) },
      paymentTransaction: {
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
        callback(tx),
      ),
    };
    const policy = {
      require: jest.fn().mockResolvedValue({
        workspace: {
          id: workspaceId,
          billingAccountId: '40000000-0000-4000-8000-000000000001',
        },
      }),
    };
    const entitlements = {
      lockBillingAccount: jest.fn().mockResolvedValue(undefined),
      resolve: jest.fn().mockResolvedValue({
        subscription: {
          id: '50000000-0000-4000-8000-000000000001',
          plan: { code: 'FREE' },
        },
        plan: { id: '60000000-0000-4000-8000-000000000001', code: 'FREE' },
        entitlements: { workspaces: { max: 1 } },
      }),
    };
    return {
      service: new WorkspaceBillingService(
        prisma as never,
        policy as never,
        entitlements as never,
      ),
      prisma,
      policy,
      entitlements,
      tx,
    };
  }

  it('separates effective account entitlement from legacy reconciliation data', async () => {
    const { service } = harness(WorkspaceSubscriptionStatus.ACTIVE);

    const result = await service.overview('en', actor, workspaceId);

    expect(result.data).toMatchObject({
      billingAuthority: 'PLATFORM_ACCOUNT',
      subscription: {
        id: '50000000-0000-4000-8000-000000000001',
        plan: { code: 'FREE' },
      },
      effectivePlan: { code: 'FREE' },
      legacySubscription: {
        id: '30000000-0000-4000-8000-000000000001',
        status: WorkspaceSubscriptionStatus.ACTIVE,
      },
      legacySubscriptionPolicy: {
        entitlementBearing: false,
        policy: 'ENTITLEMENT_NEUTRAL_RECONCILE_THEN_CANCEL',
        cancelPath: `/en/workspaces/${workspaceId}/billing/cancel`,
      },
      replacement: {
        checkoutPath: '/en/billing/me/checkout',
        uiPath: '/studio/plans',
      },
    });
  });

  it('hard-deprecates new workspace checkout with account-billing replacement metadata', async () => {
    const { service, prisma, policy } = harness();

    await expect(
      service.subscribe('en', actor, workspaceId, {
        planCode: 'PRO',
        providerKey: 'MANUAL',
        idempotencyKey: 'legacy-checkout-attempt',
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'LEGACY_WORKSPACE_CHECKOUT_DEPRECATED',
        checks: {
          billingAuthority: 'PLATFORM_ACCOUNT',
          replacement: {
            method: 'POST',
            path: '/:lang/billing/me/checkout',
            uiPath: '/studio/plans',
          },
          legacySubscriptionPolicy: 'ENTITLEMENT_NEUTRAL_RECONCILE_THEN_CANCEL',
        },
      },
    });
    await expect(
      service.subscribe('en', actor, workspaceId, {
        planCode: 'PRO',
        providerKey: 'MANUAL',
        idempotencyKey: 'legacy-checkout-attempt-2',
      }),
    ).rejects.toBeInstanceOf(GoneException);
    expect(policy.require).toHaveBeenCalled();
    expect(prisma.paymentTransaction.findUnique).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('forces pending legacy state to immediate cancellation even when period-end was requested', async () => {
    const { service, entitlements, tx } = harness(
      WorkspaceSubscriptionStatus.INCOMPLETE,
    );

    const result = await service.cancel('en', actor, workspaceId, {
      version: 4,
      atPeriodEnd: true,
    });

    expect(entitlements.lockBillingAccount).toHaveBeenCalledWith(
      tx,
      '40000000-0000-4000-8000-000000000001',
    );
    expect(tx.workspaceSubscription.updateMany).toHaveBeenCalledWith({
      where: {
        id: '30000000-0000-4000-8000-000000000001',
        workspaceId,
        version: 4,
      },
      data: {
        status: WorkspaceSubscriptionStatus.CANCELED,
        cancelAtPeriodEnd: false,
        // Jest asymmetric matchers are intentionally untyped.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        currentPeriodEnd: expect.any(Date),
        version: { increment: 1 },
      },
    });
    expect(result.data?.reconciliation).toEqual({
      billingAuthority: 'PLATFORM_ACCOUNT',
      entitlementBearing: false,
      action: 'CANCELED_IMMEDIATELY',
    });
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
    expect(tx.outboxEvent.create).toHaveBeenCalledTimes(1);
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: {
        userId: '20000000-0000-4000-8000-000000000001',
        workspaceId,
        action: 'LEGACY_WORKSPACE_SUBSCRIPTION_CANCELED',
        resource: 'WorkspaceSubscription',
        resourceId: '30000000-0000-4000-8000-000000000001',
        oldValue: {
          status: WorkspaceSubscriptionStatus.INCOMPLETE,
          cancelAtPeriodEnd: false,
          version: 4,
        },
        newValue: {
          status: WorkspaceSubscriptionStatus.CANCELED,
          cancelAtPeriodEnd: false,
          requestedAtPeriodEnd: true,
          billingAuthority: 'PLATFORM_ACCOUNT',
          entitlementBearing: false,
          action: 'CANCELED_IMMEDIATELY',
        },
        status: 'SUCCESS',
      },
    });
    expect(
      entitlements.lockBillingAccount.mock.invocationCallOrder[0],
    ).toBeLessThan(tx.$queryRaw.mock.invocationCallOrder[0]);
    expect(tx.$queryRaw.mock.invocationCallOrder[1]).toBeLessThan(
      tx.workspaceSubscription.updateMany.mock.invocationCallOrder[0],
    );
    expect(
      tx.workspaceSubscription.updateMany.mock.invocationCallOrder[0],
    ).toBeLessThan(tx.auditLog.create.mock.invocationCallOrder[0]);
  });

  it('keeps paid ACTIVE legacy history until period end without granting entitlement', async () => {
    const { service, tx } = harness(WorkspaceSubscriptionStatus.ACTIVE);

    const result = await service.cancel('en', actor, workspaceId, {
      version: 4,
      atPeriodEnd: true,
    });

    expect(tx.workspaceSubscription.updateMany).toHaveBeenCalledWith({
      where: {
        id: '30000000-0000-4000-8000-000000000001',
        workspaceId,
        version: 4,
      },
      data: { cancelAtPeriodEnd: true, version: { increment: 1 } },
    });
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      // Jest asymmetric matchers are intentionally untyped.
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      data: expect.objectContaining({
        action: 'LEGACY_WORKSPACE_SUBSCRIPTION_CANCELLATION_SCHEDULED',
      }),
    });
    expect(tx.outboxEvent.create).toHaveBeenCalledWith({
      // Jest asymmetric matchers are intentionally untyped.
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      data: expect.objectContaining({
        eventType: 'platform.billing.subscription_cancellation_scheduled.v1',
      }),
    });
    expect(result.data?.reconciliation).toEqual({
      billingAuthority: 'PLATFORM_ACCOUNT',
      entitlementBearing: false,
      action: 'CANCEL_AT_PERIOD_END',
    });
  });
});
