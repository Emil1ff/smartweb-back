import { Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { PrismaService } from '@/database/prisma.service';
import { ReplaceUserRolesDto } from '@/modules/users/dto/replace-user-roles.dto';
import { UserPolicyService } from '@/modules/users/services/user-policy.service';
import { UserSessionInvalidationService } from '@/modules/users/services/user-session-invalidation.service';
import { AuthzCacheService } from '@/modules/permissions/services/authz-cache.service';
import { PermissionCatalogSupportService } from '@/modules/permissions/services/permission-catalog-support.service';

@Injectable()
export class UserRolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: UserPolicyService,
    private readonly invalidation: UserSessionInvalidationService,
    private readonly requestContext: RequestContextService,
    private readonly authzCache: AuthzCacheService,
    private readonly support: PermissionCatalogSupportService,
  ) {}

  async list(lang: string, userId: string) {
    await this.policy.getTarget(userId);
    const assignments = await this.prisma.userRole.findMany({
      where: { userId },
      include: { role: true },
      orderBy: { role: { priority: 'desc' } },
    });
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'users.roles.retrieved',
      data: {
        userId,
        roles: assignments.map(({ role, assignedAt, assignedBy }) => ({
          ...role,
          assignedAt,
          assignedBy,
        })),
      },
    });
  }

  async replace(
    lang: string,
    actor: AuthenticatedUser,
    userId: string,
    dto: ReplaceUserRolesDto,
  ) {
    const target = await this.policy.getTarget(userId);
    await this.policy.assertCanManage(actor, target);
    const roles = await this.policy.assertAssignableRoles(actor, dto.roleIds);
    await this.prisma.$transaction(
      async (tx) => {
        await this.policy.assertNotLastRootLocked(tx, userId, dto.roleIds);
        await tx.userRole.deleteMany({ where: { userId } });
        if (roles.length)
          await tx.userRole.createMany({
            data: roles.map((role) => ({
              userId,
              roleId: role.id,
              assignedBy: actor.id,
            })),
          });
        await this.invalidation.revoke(tx, userId, 'USER_ROLES_REPLACED');
        const previousRoleIds = target.roles.map(({ role }) => role.id);
        await tx.auditLog.create({
          data: {
            userId: actor.id,
            action: 'USER_ROLES_REPLACED',
            resource: 'User',
            resourceId: userId,
            oldValue: { roleIds: previousRoleIds },
            newValue: { roleIds: dto.roleIds },
            ipAddress: this.requestContext.get()?.ip,
            status: 'SUCCESS',
          },
        });
        await this.support.outbox(
          tx,
          'iam.user.roles_changed.v1',
          'User',
          userId,
          {
            userId,
            before: previousRoleIds,
            after: dto.roleIds,
            actorId: actor.id,
          },
        );
      },
      { isolationLevel: 'Serializable' },
    );
    await this.authzCache.invalidate(userId);
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'users.roles.updated',
      data: {
        userId,
        roles: roles.map((role) => ({
          id: role.id,
          name: role.name,
          code: role.normalizedName,
          priority: role.priority,
          isRoot: role.isRoot,
        })),
      },
    });
  }
}
