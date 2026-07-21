import { ForbiddenException } from '@nestjs/common';
import { RolesService } from '@/modules/roles/services/roles.service';

describe('RolesService invariants', () => {
  const prisma = {
    role: { create: jest.fn() },
    userRole: { findMany: jest.fn() },
  };
  const service = new RolesService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const rootActor = { id: 'actor', isRoot: true } as never;

  beforeEach(() => jest.clearAllMocks());

  it('reserves the ROOT normalized name', async () => {
    await expect(
      service.create('en', rootActor, { name: ' root ', priority: 10 }),
    ).rejects.toMatchObject({ response: { code: 'ROLE_ROOT_RESERVED' } });
    expect(prisma.role.create).not.toHaveBeenCalled();
  });

  it('blocks regular mutation of Root', async () => {
    Reflect.set(
      service,
      'require',
      jest.fn().mockResolvedValue({
        id: 'root',
        isRoot: true,
        isSystem: true,
        priority: 1000,
        _count: { users: 1, permissions: 0 },
      }),
    );
    await expect(
      service.remove('en', rootActor, 'root'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
