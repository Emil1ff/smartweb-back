import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { PrismaService } from '@/database/prisma.service';
import { AuthzCacheService } from '@/modules/permissions/services/authz-cache.service';
import { PermissionCatalogSupportService } from '@/modules/permissions/services/permission-catalog-support.service';
import { ReplaceRolePermissionsDto } from '@/modules/roles/dto/role.dto';

const SECURITY_PERMISSION_PREFIXES = ['Roles.', 'Permissions.', 'Modules.'];
const SECURITY_PERMISSION_CODES = new Set(['Users.AssignRole']);

@Injectable()
export class RolePermissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: AuthzCacheService,
    private readonly support: PermissionCatalogSupportService,
    private readonly context: RequestContextService,
  ) {}

  async get(lang: string, roleId: string) {
    const role = await this.require(roleId);
    const permissions = role.isRoot
      ? [{ id: '*', code: '*', name: 'All permissions', module: null }]
      : (
          await this.prisma.rolePermission.findMany({
            where: { roleId },
            include: { permission: { include: { module: true } } },
            orderBy: { permission: { code: 'asc' } },
          })
        ).map((x) => ({
          ...x.permission,
          grantedBy: x.grantedBy,
          grantedAt: x.grantedAt,
        }));
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'roles.permissions.retrieved',
      data: { roleId, permissions },
    });
  }

  async replace(
    lang: string,
    actor: AuthenticatedUser,
    roleId: string,
    dto: ReplaceRolePermissionsDto,
  ) {
    const role = await this.require(roleId);
    if (role.isRoot)
      throw new ForbiddenException({
        code: 'ROLE_ROOT_IMMUTABLE',
        message: 'Root permissions are virtual and cannot be changed.',
      });
    if (role.isSystem && !actor.isRoot)
      throw new ForbiddenException({
        code: 'ROLE_SYSTEM_PERMISSIONS_PROTECTED',
        message: 'Only Root can change permissions on a system role.',
      });
    if (!actor.isRoot) {
      const actorRoles = await this.prisma.userRole.findMany({
        where: { userId: actor.id, role: { isActive: true } },
        select: { role: { select: { priority: true } } },
      });
      if (
        role.priority >= Math.max(0, ...actorRoles.map((x) => x.role.priority))
      )
        throw new ForbiddenException({
          code: 'ROLE_PRIORITY_FORBIDDEN',
          message: 'You cannot manage an equal or higher priority role.',
        });
    }
    const { updated, userIds, permissions } = await this.prisma.$transaction(
      async (tx) => {
        const permissions = await tx.permission.findMany({
          where: {
            id: { in: dto.permissionIds },
            isActive: true,
            module: { isActive: true },
          },
          select: { id: true, code: true },
        });
        if (permissions.length !== dto.permissionIds.length)
          throw new NotFoundException({
            code: 'PERMISSION_NOT_FOUND',
            message: 'One or more active permissions were not found.',
          });
        const before = await tx.rolePermission.findMany({
          where: { roleId },
          select: {
            permissionId: true,
            permission: { select: { code: true } },
          },
        });
        await this.assertDelegation(
          tx,
          actor,
          before.map(({ permission }) => permission.code),
          permissions,
        );
        const locked = await tx.role.updateMany({
          where: { id: roleId, version: dto.version },
          data: { version: { increment: 1 } },
        });
        if (!locked.count)
          throw new ConflictException({
            code: 'RESOURCE_VERSION_CONFLICT',
            message: 'Role was changed by another request.',
          });
        await tx.rolePermission.deleteMany({ where: { roleId } });
        if (permissions.length)
          await tx.rolePermission.createMany({
            data: permissions.map((permission) => ({
              roleId,
              permissionId: permission.id,
              grantedBy: actor.id,
            })),
          });
        const assignments = await tx.userRole.findMany({
          where: { roleId },
          select: { userId: true },
        });
        const userIds = assignments.map((x) => x.userId);
        await tx.auditLog.create({
          data: {
            userId: actor.id,
            action: 'ROLE_PERMISSIONS_REPLACED',
            resource: 'Role',
            resourceId: roleId,
            description: dto.reason,
            oldValue: { permissionIds: before.map((x) => x.permissionId) },
            newValue: { permissionIds: dto.permissionIds },
            ipAddress: this.context.get()?.ip,
            status: 'SUCCESS',
          },
        });
        await this.support.outbox(
          tx,
          'iam.role.permissions_changed.v1',
          'Role',
          roleId,
          {
            roleId,
            before: before.map((x) => x.permissionId),
            after: dto.permissionIds,
            actorId: actor.id,
            reason: dto.reason ?? null,
            affectedUsers: userIds,
          },
        );
        const updated = await tx.role.findUniqueOrThrow({
          where: { id: roleId },
        });
        return { updated, userIds, permissions };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    await this.cache.invalidateMany(userIds);
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'roles.permissions.updated',
      data: {
        roleId,
        version: updated.version,
        permissions,
        affectedUsers: userIds.length,
      },
    });
  }

  private async require(id: string) {
    const role = await this.prisma.role.findUnique({ where: { id } });
    if (!role)
      throw new NotFoundException({
        code: 'ROLE_NOT_FOUND',
        message: 'Role was not found.',
      });
    return role;
  }

  private async assertDelegation(
    tx: Prisma.TransactionClient,
    actor: AuthenticatedUser,
    currentCodes: string[],
    requested: Array<{ id: string; code: string }>,
  ): Promise<void> {
    if (actor.isRoot) return;
    if (
      currentCodes.some((code) => this.securitySensitive(code)) ||
      requested.some(({ code }) => this.securitySensitive(code))
    )
      throw new ForbiddenException({
        code: 'ROLE_SECURITY_SENSITIVE_PERMISSIONS_PROTECTED',
        message:
          'Only Root can create or change a security-administration role.',
      });
    if (!requested.length) return;
    const actorPermissions = await tx.rolePermission.findMany({
      where: {
        permissionId: { in: requested.map(({ id }) => id) },
        role: {
          isActive: true,
          users: { some: { userId: actor.id } },
        },
        permission: { isActive: true, module: { isActive: true } },
      },
      select: { permissionId: true },
    });
    const grantedIds = new Set(
      actorPermissions.map(({ permissionId }) => permissionId),
    );
    const deniedCodes = requested
      .filter(({ id }) => !grantedIds.has(id))
      .map(({ code }) => code);
    if (deniedCodes.length)
      throw new ForbiddenException({
        code: 'ROLE_PERMISSION_DELEGATION_FORBIDDEN',
        message: 'You can grant only your own effective permissions.',
        errors: [{ permissionCodes: deniedCodes }],
      });
  }

  private securitySensitive(code: string): boolean {
    return (
      SECURITY_PERMISSION_CODES.has(code) ||
      SECURITY_PERMISSION_PREFIXES.some((prefix) => code.startsWith(prefix))
    );
  }
}
