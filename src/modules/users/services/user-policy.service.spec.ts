/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import { UserPolicyService } from '@/modules/users/services/user-policy.service';

const actor = (
  overrides: Partial<AuthenticatedUser> = {},
): AuthenticatedUser => ({
  id: 'actor-id',
  sessionId: 'session-id',
  authenticatedAt: new Date(),
  username: 'actor',
  email: 'actor@example.com',
  isRoot: false,
  roles: ['ADMIN'],
  permissions: [],
  ...overrides,
});

const target = (priority = 10, isRoot = false) => ({
  id: 'target-id',
  roles: [{ role: { id: 'role-id', priority, isRoot } }],
});

describe('UserPolicyService', () => {
  it('blocks self lifecycle mutations', async () => {
    const service = new UserPolicyService({} as never);
    await expect(
      service.assertCanManage(actor(), {
        ...target(),
        id: 'actor-id',
      } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('blocks a non-root operator from managing an equal priority target', async () => {
    const prisma = {
      user: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ roles: [{ role: { priority: 10 } }] }),
      },
    };
    const service = new UserPolicyService(prisma as never);
    await expect(
      service.assertCanManage(actor(), target(10) as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows Root to manage another Root', async () => {
    const service = new UserPolicyService({} as never);
    await expect(
      service.assertCanManage(
        actor({ isRoot: true }),
        target(1000, true) as never,
      ),
    ).resolves.toBeUndefined();
  });

  it('protects the last active Root', async () => {
    const prisma = { user: { count: jest.fn().mockResolvedValue(1) } };
    const service = new UserPolicyService(prisma as never);
    await expect(
      service.assertNotLastRoot(target(1000, true) as never),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('serializes last-Root checks and excludes locked Roots from the usable count', async () => {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      user: {
        findUnique: jest.fn().mockResolvedValue(target(1000, true)),
        count: jest.fn().mockResolvedValue(1),
      },
    };
    const service = new UserPolicyService({} as never);
    await expect(
      service.assertNotLastRootLocked(tx as never, 'target-id'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.user.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          isActive: true,
          isLocked: false,
          deletedAt: null,
        }),
      }),
    );
  });
});
