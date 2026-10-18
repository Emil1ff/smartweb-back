import { GoneException } from '@nestjs/common';
import { PaymentTransactionStatus } from '@prisma/client';
import { PlatformBillingService } from '@/modules/billing/services/platform-billing.service';

describe('PlatformBillingService legacy manual reconciliation', () => {
  it('does not activate a pending legacy workspace payment', async () => {
    const transactionId = '10000000-0000-4000-8000-000000000001';
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      paymentTransaction: {
        findUnique: jest.fn().mockResolvedValue({
          id: transactionId,
          workspaceId: '20000000-0000-4000-8000-000000000001',
          providerId: '30000000-0000-4000-8000-000000000001',
          version: 2,
          status: PaymentTransactionStatus.PENDING,
          amountMinor: 2500,
          provider: { key: 'MANUAL' },
          invoice: {
            id: '40000000-0000-4000-8000-000000000001',
            subscription: {
              id: '50000000-0000-4000-8000-000000000001',
            },
            plan: { id: '60000000-0000-4000-8000-000000000001' },
          },
        }),
        update: jest.fn(),
      },
      billingInvoice: { update: jest.fn() },
      workspaceSubscription: { update: jest.fn() },
      auditLog: { create: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
        callback(tx),
      ),
    };
    const service = new PlatformBillingService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.confirmManual(
        'en',
        { id: '70000000-0000-4000-8000-000000000001' } as never,
        transactionId,
        { version: 2 },
      ),
    ).rejects.toMatchObject({
      response: {
        code: 'LEGACY_WORKSPACE_CHECKOUT_DEPRECATED',
        checks: {
          billingAuthority: 'PLATFORM_ACCOUNT',
          transactionId,
          replacement: {
            method: 'POST',
            path: '/:lang/billing/me/checkout',
            uiPath: '/studio/plans',
          },
        },
      },
    });
    await expect(
      service.confirmManual(
        'en',
        { id: '70000000-0000-4000-8000-000000000001' } as never,
        transactionId,
        { version: 2 },
      ),
    ).rejects.toBeInstanceOf(GoneException);
    expect(tx.paymentTransaction.update).not.toHaveBeenCalled();
    expect(tx.billingInvoice.update).not.toHaveBeenCalled();
    expect(tx.workspaceSubscription.update).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });
});
