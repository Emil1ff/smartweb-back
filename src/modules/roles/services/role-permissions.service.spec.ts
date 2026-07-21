import { ForbiddenException } from '@nestjs/common';
import { RolePermissionsService } from '@/modules/roles/services/role-permissions.service';

describe('RolePermissionsService invariants', () => {
  it('does not allow materialized assignments for Root', async () => {
    const prisma = {
      role: {
        findUnique: jest.fn().mockResolvedValue({ id: 'root', isRoot: true }),
      },
    };
    const service = new RolePermissionsService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await expect(
      service.replace('en', { id: 'actor', isRoot: true } as never, 'root', {
        permissionIds: [],
        version: 1,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
