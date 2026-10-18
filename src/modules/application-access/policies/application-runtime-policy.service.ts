import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApplicationAccessMode,
  ApplicationMemberRole,
  ApplicationMembershipStatus,
  ApplicationVisibility,
} from '@prisma/client';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';

@Injectable()
export class ApplicationRuntimePolicyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly context: RequestContextService,
  ) {}

  async resolve(actor: AuthenticatedUser | undefined, applicationId: string) {
    const application = await this.prisma.application.findFirst({
      where: {
        id: applicationId,
        deletedAt: null,
        workspace: { deletedAt: null },
      },
      select: {
        id: true,
        workspaceId: true,
        name: true,
        slug: true,
        status: true,
        publishedVersion: true,
        visibility: true,
        accessMode: true,
        panelMode: true,
        registrationMode: true,
        memberships: {
          where: {
            userId: actor?.id ?? '00000000-0000-0000-0000-000000000000',
            status: ApplicationMembershipStatus.ACTIVE,
            deletedAt: null,
          },
          select: {
            id: true,
            userId: true,
            role: true,
            status: true,
            version: true,
            roles: {
              where: {
                role: {
                  isActive: true,
                  deletedAt: null,
                  applicationId,
                },
              },
              select: {
                role: {
                  select: {
                    id: true,
                    name: true,
                    priority: true,
                    isDefault: true,
                    isOwner: true,
                    permissions: {
                      where: {
                        permission: { isActive: true, applicationId },
                      },
                      select: {
                        permission: {
                          select: { id: true, code: true, name: true },
                        },
                        recordScope: true,
                      },
                    },
                  },
                },
              },
            },
          },
          take: 1,
        },
      },
    });
    if (!application)
      throw new NotFoundException({
        code: 'APPLICATION_NOT_FOUND',
        message: 'Application was not found.',
      });
    const membership = application.memberships[0];
    if (
      application.visibility !== ApplicationVisibility.PUBLIC &&
      !actor?.isRoot &&
      !membership
    )
      throw new NotFoundException({
        code: 'APPLICATION_RUNTIME_ACCESS_NOT_FOUND',
        message: 'Application runtime access was not found.',
      });
    const isOwner =
      actor?.isRoot === true ||
      membership?.role === ApplicationMemberRole.OWNER;
    const roles =
      membership?.roles.map(({ role }) => ({
        ...role,
        permissions: role.permissions.map(({ permission, recordScope }) => ({
          ...permission,
          recordScope,
        })),
      })) ?? [];
    const membershipInfo = membership
      ? {
          id: membership.id,
          userId: membership.userId,
          role: membership.role,
          status: membership.status,
          version: membership.version,
        }
      : undefined;
    const permissionCodes = [
      ...new Set(
        roles.flatMap(({ permissions }) => permissions.map(({ code }) => code)),
      ),
    ].sort();
    const roleIds = roles.map(({ id }) => id);
    const recordScopes = roles.reduce<
      Record<string, Array<'ALL' | 'OWN' | 'ASSIGNED'>>
    >((result, role) => {
      for (const permission of role.permissions) {
        if (!permission.recordScope) continue;
        const scopes = result[permission.code] ?? [];
        if (!scopes.includes(permission.recordScope))
          scopes.push(permission.recordScope);
        result[permission.code] = scopes;
      }
      return result;
    }, {});
    this.context.setScope({
      workspaceId: application.workspaceId,
      applicationId: application.id,
    });
    return {
      application: { ...application, memberships: undefined },
      membership: membershipInfo,
      roles,
      roleIds,
      permissionCodes,
      recordScopes,
      isOwner,
    };
  }

  assertPermission(
    scope: Awaited<ReturnType<ApplicationRuntimePolicyService['resolve']>>,
    permissionCode: string,
  ) {
    if (
      !scope.isOwner &&
      scope.application.accessMode === ApplicationAccessMode.RBAC &&
      !scope.permissionCodes.includes(permissionCode)
    )
      throw new ForbiddenException({
        code: 'APPLICATION_PERMISSION_REQUIRED',
        message: `Application permission ${permissionCode} is required.`,
      });
  }

  assertMutationAccess(
    scope: Awaited<ReturnType<ApplicationRuntimePolicyService['resolve']>>,
  ) {
    if (!scope.isOwner && !scope.membership)
      throw new ForbiddenException({
        code: 'APPLICATION_MEMBERSHIP_REQUIRED',
        message: 'Active application membership is required to modify data.',
      });
  }
}
