import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PermissionGuard } from '@/common/guards/permission.guard';
import { RoleGuard } from '@/common/guards/role.guard';
import { RootGuard } from '@/common/guards/root.guard';

function context(user: Record<string, unknown>): ExecutionContext {
  return {
    getHandler: () => function handler() {},
    getClass: () => class Controller {},
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

describe('authorization guards', () => {
  it('allows Root without an explicit permission assignment', () => {
    const reflector = {
      getAllAndOverride: () => ['Users.Delete'],
    } as unknown as Reflector;
    const guard = new PermissionGuard(reflector);
    expect(guard.canActivate(context({ isRoot: true, permissions: [] }))).toBe(
      true,
    );
  });

  it('rejects a user missing a required permission', () => {
    const reflector = {
      getAllAndOverride: () => ['Users.Delete'],
    } as unknown as Reflector;
    const guard = new PermissionGuard(reflector);
    expect(() =>
      guard.canActivate(
        context({ isRoot: false, permissions: ['Users.View'] }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('accepts a matching normalized role', () => {
    const reflector = {
      getAllAndOverride: () => ['admin'],
    } as unknown as Reflector;
    const guard = new RoleGuard(reflector);
    expect(
      guard.canActivate(context({ isRoot: false, roles: ['ADMIN'] })),
    ).toBe(true);
  });

  it('restricts root-only operations', () => {
    const reflector = { getAllAndOverride: () => true } as unknown as Reflector;
    const guard = new RootGuard(reflector);
    expect(() => guard.canActivate(context({ isRoot: false }))).toThrow(
      ForbiddenException,
    );
  });
});
