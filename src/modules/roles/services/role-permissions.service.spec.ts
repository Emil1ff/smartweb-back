import { ForbiddenException } from '@nestjs/common';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import { RolePermissionsService } from '@/modules/roles/services/role-permissions.service';

const actor = (overrides: Partial<AuthenticatedUser> = {}) =>
  ({
    id: 'actor-id',
    sessionId: 'session-id',
    authenticatedAt: new Date(),
    username: 'actor',
    email: 'actor@example.com',
    isRoot: false,
    roles: [],
    permissions: ['Roles.AssignPermissions'],
    ...overrides,
  }) satisfies AuthenticatedUser;

const targetRole = (overrides: Record<string, unknown> = {}) => ({
  id: 'target-role-id',
  priority: 100,
  isRoot: false,
  isSystem: false,
  version: 1,
  ...overrides,
});

function harness(role = targetRole()) {
  const tx = {
    permission: { findMany: jest.fn() },
    rolePermission: {
      findMany: jest.fn(),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    role: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest
        .fn()
        .mockResolvedValue({ ...role, version: Number(role.version) + 1 }),
    },
    userRole: { findMany: jest.fn().mockResolvedValue([]) },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma = {
    role: { findUnique: jest.fn().mockResolvedValue(role) },
    userRole: {
      findMany: jest.fn().mockResolvedValue([{ role: { priority: 500 } }]),
    },
    $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
      callback(tx),
    ),
  };
  const cache = { invalidateMany: jest.fn().mockResolvedValue(undefined) };
  const support = { outbox: jest.fn().mockResolvedValue({}) };
  const context = { get: jest.fn().mockReturnValue({ ip: '127.0.0.1' }) };
  return {
    service: new RolePermissionsService(
      prisma as never,
      cache as never,
      support as never,
      context as never,
    ),
    prisma,
    tx,
    cache,
    support,
  };
}

describe('RolePermissionsService invariants', () => {
  it('does not allow materialized assignments for Root', async () => {
    const { service } = harness(targetRole({ id: 'root', isRoot: true }));

    await expect(
      service.replace('en', actor({ isRoot: true }), 'root', {
        permissionIds: [],
        version: 1,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('protects system role permissions from non-Root actors', async () => {
    const { service, prisma } = harness(targetRole({ isSystem: true }));

    await expect(
      service.replace('en', actor(), 'target-role-id', {
        permissionIds: [],
        version: 1,
      }),
    ).rejects.toMatchObject({
      response: { code: 'ROLE_SYSTEM_PERMISSIONS_PROTECTED' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("rejects permissions outside the actor's current effective grants", async () => {
    const { service, tx } = harness();
    tx.permission.findMany.mockResolvedValue([
      { id: 'delete-records', code: 'Records.Delete' },
    ]);
    tx.rolePermission.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    await expect(
      service.replace('en', actor(), 'target-role-id', {
        permissionIds: ['delete-records'],
        version: 1,
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'ROLE_PERMISSION_DELEGATION_FORBIDDEN',
        errors: [{ permissionCodes: ['Records.Delete'] }],
      },
    });
    expect(tx.rolePermission.findMany).toHaveBeenNthCalledWith(2, {
      where: {
        permissionId: { in: ['delete-records'] },
        role: {
          isActive: true,
          users: { some: { userId: 'actor-id' } },
        },
        permission: { isActive: true, module: { isActive: true } },
      },
      select: { permissionId: true },
    });
    expect(tx.role.updateMany).not.toHaveBeenCalled();
  });

  it('lets a non-Root actor delegate an active permission they hold', async () => {
    const { service, tx, cache, support } = harness();
    tx.permission.findMany.mockResolvedValue([
      { id: 'view-records', code: 'Records.View' },
    ]);
    tx.rolePermission.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ permissionId: 'view-records' }]);

    await service.replace('en', actor(), 'target-role-id', {
      permissionIds: ['view-records'],
      version: 1,
      reason: 'least privilege',
    });

    expect(tx.rolePermission.createMany).toHaveBeenCalledWith({
      data: [
        {
          roleId: 'target-role-id',
          permissionId: 'view-records',
          grantedBy: 'actor-id',
        },
      ],
    });
    expect(support.outbox).toHaveBeenCalledWith(
      tx,
      'iam.role.permissions_changed.v1',
      'Role',
      'target-role-id',
      expect.any(Object),
    );
    expect(cache.invalidateMany).toHaveBeenCalledWith([]);
  });

  it('reserves security-administration permissions for Root', async () => {
    const { service, tx } = harness();
    tx.permission.findMany.mockResolvedValue([
      { id: 'assign-role-permissions', code: 'Roles.AssignPermissions' },
    ]);
    tx.rolePermission.findMany.mockResolvedValueOnce([]);

    await expect(
      service.replace('en', actor(), 'target-role-id', {
        permissionIds: ['assign-role-permissions'],
        version: 1,
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'ROLE_SECURITY_SENSITIVE_PERMISSIONS_PROTECTED',
      },
    });
    expect(tx.role.updateMany).not.toHaveBeenCalled();
  });

  it('prevents non-Root actors from altering an existing security role', async () => {
    const { service, tx } = harness();
    tx.permission.findMany.mockResolvedValue([]);
    tx.rolePermission.findMany.mockResolvedValueOnce([
      {
        permissionId: 'assign-users-role',
        permission: { code: 'Users.AssignRole' },
      },
    ]);

    await expect(
      service.replace('en', actor(), 'target-role-id', {
        permissionIds: [],
        version: 1,
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'ROLE_SECURITY_SENSITIVE_PERMISSIONS_PROTECTED',
      },
    });
    expect(tx.rolePermission.deleteMany).not.toHaveBeenCalled();
  });

  it('gives Root an explicit delegation bypass, including system roles', async () => {
    const role = targetRole({ isSystem: true });
    const { service, prisma, tx } = harness(role);
    tx.permission.findMany.mockResolvedValue([
      { id: 'assign-role-permissions', code: 'Roles.AssignPermissions' },
    ]);
    tx.rolePermission.findMany.mockResolvedValueOnce([]);

    await service.replace('en', actor({ isRoot: true }), 'target-role-id', {
      permissionIds: ['assign-role-permissions'],
      version: 1,
    });

    expect(prisma.userRole.findMany).not.toHaveBeenCalled();
    expect(tx.rolePermission.findMany).toHaveBeenCalledTimes(1);
    expect(tx.rolePermission.createMany).toHaveBeenCalledTimes(1);
  });
});
