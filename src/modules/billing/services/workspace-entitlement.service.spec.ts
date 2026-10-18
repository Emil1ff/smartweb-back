import { HttpException } from '@nestjs/common';
import { WorkspaceEntitlementService } from '@/modules/billing/services/workspace-entitlement.service';

describe('WorkspaceEntitlementService billing authority', () => {
  const account = {
    id: 'billing-account-id',
    type: 'PERSONAL',
    name: 'alice personal',
    ownerUserId: 'user-id',
  };
  const plan = {
    id: 'plan-id',
    code: 'PRO',
    entitlements: {
      workspaces: { max: 2 },
      team_members: { max: 5 },
      storage_mb: { max: 512 },
    },
  };
  const subscriptionFindFirst = jest.fn();
  const workspaceCount = jest.fn();
  const workspaceFindMany = jest.fn();
  const fileAssetAggregate = jest.fn();
  const billingPlanFindFirst = jest.fn();
  const prisma = {
    platformAccountSubscription: { findFirst: subscriptionFindFirst },
    workspace: { count: workspaceCount, findMany: workspaceFindMany },
    fileAsset: { aggregate: fileAssetAggregate },
    billingPlan: { findFirst: billingPlanFindFirst },
  };
  const accounts = {
    requireForWorkspace: jest.fn(),
    requirePersonal: jest.fn(),
  };
  const service = new WorkspaceEntitlementService(
    prisma as never,
    accounts as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    accounts.requireForWorkspace.mockResolvedValue(account);
    accounts.requirePersonal.mockResolvedValue(account);
    subscriptionFindFirst.mockResolvedValue({
      id: 'subscription-id',
      billingAccountId: account.id,
      plan,
    });
  });

  it('uses workspace.billingAccountId and never workspace owner ordering', async () => {
    const result = await service.resolve('workspace-id');

    expect(accounts.requireForWorkspace).toHaveBeenCalledWith(
      'workspace-id',
      prisma,
    );
    expect(subscriptionFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        // Jest asymmetric matchers are intentionally untyped.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        where: expect.objectContaining({ billingAccountId: account.id }),
      }),
    );
    expect(result.billingAccount.id).toBe(account.id);
    expect(result.plan?.code).toBe('PRO');
  });

  it('counts every active workspace bound to the billing account', async () => {
    workspaceCount.mockResolvedValue(1);

    await expect(
      service.assertBillingAccountWorkspaceQuota(account.id),
    ).resolves.toBeUndefined();
    expect(workspaceCount).toHaveBeenCalledWith({
      where: { billingAccountId: account.id, deletedAt: null },
    });
  });

  it('rejects creation when the bound account quota is exhausted', async () => {
    workspaceCount.mockResolvedValue(2);

    await expect(
      service.assertBillingAccountWorkspaceQuota(account.id),
    ).rejects.toBeInstanceOf(HttpException);
  });

  it('returns billing account scope together with storage limits', async () => {
    await expect(
      service.scopedLimit('workspace-id', 'storage_mb.max'),
    ).resolves.toEqual({ billingAccountId: account.id, maximum: 512 });
  });

  it('uses the provided transaction client for entitlement and quota reads', async () => {
    const txSubscriptionFindFirst = jest.fn().mockResolvedValue({
      id: 'subscription-id',
      billingAccountId: account.id,
      plan,
    });
    const txWorkspaceCount = jest.fn().mockResolvedValue(1);
    const tx = {
      platformAccountSubscription: { findFirst: txSubscriptionFindFirst },
      workspace: { count: txWorkspaceCount },
      billingPlan: { findFirst: jest.fn() },
    };

    await expect(
      service.assertBillingAccountWorkspaceQuota(account.id, tx as never),
    ).resolves.toBeUndefined();

    expect(txWorkspaceCount).toHaveBeenCalledTimes(1);
    expect(txSubscriptionFindFirst).toHaveBeenCalledTimes(1);
    expect(workspaceCount).not.toHaveBeenCalled();
    expect(subscriptionFindFirst).not.toHaveBeenCalled();
  });

  it('falls back to FREE when the stored subscription is expired or inactive', async () => {
    const free = {
      id: 'free-plan-id',
      code: 'FREE',
      entitlements: {
        workspaces: { max: 1 },
        team_members: { max: 2 },
        storage_mb: { max: 250 },
      },
    };
    subscriptionFindFirst.mockResolvedValue(null);
    billingPlanFindFirst.mockResolvedValue(free);

    await expect(
      service.resolveBillingAccount(account.id, account as never),
    ).resolves.toEqual({
      billingAccount: account,
      plan: free,
      subscription: null,
      entitlements: free.entitlements,
    });
    expect(subscriptionFindFirst).toHaveBeenCalledWith({
      where: {
        billingAccountId: account.id,
        status: { in: ['ACTIVE', 'TRIALING'] },
        OR: [
          { currentPeriodEnd: null },
          // Jest asymmetric matchers are intentionally untyped.
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          { currentPeriodEnd: { gt: expect.any(Date) } },
        ],
      },
      include: { plan: true },
    });
  });

  it('returns a complete workspace/team/storage impact for an incompatible downgrade', async () => {
    workspaceFindMany.mockResolvedValue([
      {
        id: 'workspace-1',
        _count: { memberships: 2, invitations: 1 },
      },
      {
        id: 'workspace-2',
        _count: { memberships: 1, invitations: 0 },
      },
    ]);
    fileAssetAggregate.mockResolvedValue({
      _sum: { sizeBytes: 300n * 1024n * 1024n },
    });

    await expect(
      service.assertBillingAccountPlanChange(prisma as never, account.id, {
        code: 'FREE',
        entitlements: {
          workspaces: { max: 1 },
          team_members: { max: 2 },
          storage_mb: { max: 250 },
        },
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'BILLING_PLAN_DOWNGRADE_USAGE_CONFLICT',
        checks: {
          currentPlanCode: 'PRO',
          targetPlanCode: 'FREE',
          // Jest asymmetric matchers are intentionally untyped.
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          violations: expect.arrayContaining([
            expect.objectContaining({
              key: 'workspaces.max',
              currentCount: 2,
              maximum: 1,
            }),
            expect.objectContaining({
              key: 'team_members.max',
              workspaceId: 'workspace-1',
              currentCount: 3,
              maximum: 2,
            }),
            expect.objectContaining({
              key: 'storage_mb.max',
              currentBytes: (300n * 1024n * 1024n).toString(),
              maximumMb: 250,
            }),
          ]),
        },
      },
    });
  });

  it('does not query usage when the target plan does not lower a guarded limit', async () => {
    await expect(
      service.assertBillingAccountPlanChange(prisma as never, account.id, {
        code: 'ENTERPRISE',
        entitlements: {
          workspaces: { max: 20 },
          team_members: { max: 100 },
          storage_mb: { max: 20_480 },
        },
      }),
    ).resolves.toBeUndefined();

    expect(workspaceFindMany).not.toHaveBeenCalled();
    expect(fileAssetAggregate).not.toHaveBeenCalled();
  });
});
