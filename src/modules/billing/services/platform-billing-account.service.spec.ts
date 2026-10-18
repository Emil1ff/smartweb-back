import { ConflictException } from '@nestjs/common';
import { PlatformBillingAccountService } from '@/modules/billing/services/platform-billing-account.service';

describe('PlatformBillingAccountService', () => {
  const personalAccount = {
    id: 'personal-account-id',
    key: 'personal:user-id',
    type: 'PERSONAL',
    name: 'alice personal',
    ownerUserId: 'user-id',
  };
  const personalFindUnique = jest.fn();
  const workspaceFindUnique = jest.fn();
  const prisma = {
    platformBillingAccount: { findUnique: personalFindUnique },
    workspace: { findUnique: workspaceFindUnique },
  };
  const service = new PlatformBillingAccountService(prisma as never);

  beforeEach(() => jest.clearAllMocks());

  it('resolves the actor personal account explicitly', async () => {
    personalFindUnique.mockResolvedValue(personalAccount);

    await expect(service.requirePersonal('user-id')).resolves.toBe(
      personalAccount,
    );
    expect(personalFindUnique).toHaveBeenCalledWith({
      where: { key: 'personal:user-id' },
    });
  });

  it('resolves the billing account bound to a workspace', async () => {
    workspaceFindUnique.mockResolvedValue({
      billingAccount: personalAccount,
    });

    await expect(service.requireForWorkspace('workspace-id')).resolves.toBe(
      personalAccount,
    );
    expect(workspaceFindUnique).toHaveBeenCalledWith({
      where: { id: 'workspace-id' },
      select: { billingAccount: true },
    });
  });

  it('fails closed instead of inferring authority from workspace owners', async () => {
    workspaceFindUnique.mockResolvedValue(null);

    await expect(
      service.requireForWorkspace('workspace-id'),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('provides the shared row lock used by quota and checkout transactions', async () => {
    const queryRaw = jest.fn().mockResolvedValue([{ id: personalAccount.id }]);

    await expect(
      service.lock({ $queryRaw: queryRaw } as never, personalAccount.id),
    ).resolves.toBeUndefined();

    expect(queryRaw).toHaveBeenCalledTimes(1);
  });
});
