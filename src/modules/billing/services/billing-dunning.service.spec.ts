import { WorkspaceSubscriptionStatus } from '@prisma/client';
import { BillingDunningService } from '@/modules/billing/services/billing-dunning.service';

describe('BillingDunningService platform-account expiry', () => {
  it('marks an expired account subscription PAST_DUE under its billing-account lock', async () => {
    const billingAccountId = '10000000-0000-4000-8000-000000000001';
    const ownerUserId = '20000000-0000-4000-8000-000000000001';
    const subscriptionId = '30000000-0000-4000-8000-000000000001';
    const expiredAt = new Date('2026-10-17T00:00:00.000Z');
    const tx = {
      platformAccountSubscription: {
        findUnique: jest.fn().mockResolvedValue({
          status: WorkspaceSubscriptionStatus.ACTIVE,
          currentPeriodEnd: expiredAt,
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
      outboxEvent: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      workspaceSubscription: { findMany: jest.fn().mockResolvedValue([]) },
      platformAccountSubscription: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: subscriptionId,
            billingAccountId,
            billingAccount: {
              name: 'Alice SmartWeb account',
              ownerUserId,
            },
          },
        ]),
      },
      user: {
        findFirst: jest.fn().mockResolvedValue({ id: 'root-user-id' }),
      },
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
        callback(tx),
      ),
    };
    const notifications = {
      createForUsers: jest
        .fn()
        .mockResolvedValue({ recipientCount: 1, emailSent: 1 }),
    };
    const accounts = { lock: jest.fn().mockResolvedValue(undefined) };
    const service = new BillingDunningService(
      prisma as never,
      notifications as never,
      accounts as never,
      {
        get: jest.fn((_key: string, fallback: string) => fallback),
      } as never,
    );

    await expect(service.runOnce()).resolves.toEqual({
      marked: 1,
      accountMarked: 1,
      legacyMarked: 0,
      notified: 1,
      emailsSent: 1,
    });
    expect(accounts.lock).toHaveBeenCalledWith(tx, billingAccountId);
    expect(tx.platformAccountSubscription.updateMany).toHaveBeenCalledWith({
      where: {
        id: subscriptionId,
        status: WorkspaceSubscriptionStatus.ACTIVE,
        // Jest asymmetric matchers are intentionally untyped.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        currentPeriodEnd: { lt: expect.any(Date) },
      },
      data: { status: WorkspaceSubscriptionStatus.PAST_DUE },
    });
    expect(accounts.lock.mock.invocationCallOrder[0]).toBeLessThan(
      tx.platformAccountSubscription.updateMany.mock.invocationCallOrder[0],
    );
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: {
        userId: 'root-user-id',
        action: 'PLATFORM_ACCOUNT_SUBSCRIPTION_PAST_DUE',
        resource: 'PlatformAccountSubscription',
        resourceId: subscriptionId,
        oldValue: {
          status: WorkspaceSubscriptionStatus.ACTIVE,
          currentPeriodEnd: expiredAt.toISOString(),
        },
        newValue: {
          status: WorkspaceSubscriptionStatus.PAST_DUE,
          billingAccountId,
          reason: 'CURRENT_PERIOD_EXPIRED',
        },
        status: 'SUCCESS',
      },
    });
    expect(tx.outboxEvent.create).toHaveBeenCalledWith({
      data: {
        eventType: 'platform.account_subscription.past_due.v1',
        aggregateType: 'PlatformAccountSubscription',
        aggregateId: subscriptionId,
        payload: {
          billingAccountId,
          previousStatus: WorkspaceSubscriptionStatus.ACTIVE,
          status: WorkspaceSubscriptionStatus.PAST_DUE,
          reason: 'CURRENT_PERIOD_EXPIRED',
        },
      },
    });
    expect(
      tx.platformAccountSubscription.updateMany.mock.invocationCallOrder[0],
    ).toBeLessThan(tx.auditLog.create.mock.invocationCallOrder[0]);
    expect(notifications.createForUsers).toHaveBeenCalledWith({
      createdBy: 'root-user-id',
      userIds: [ownerUserId],
      type: 'WARNING',
      title: 'Payment overdue: Alice SmartWeb account',
      message:
        'Your subscription for Alice SmartWeb account is past due. Update payment details to restore full access.',
      actionUrl: '/studio/plans',
      marketing: false,
      sendEmail: true,
    });
  });
});
