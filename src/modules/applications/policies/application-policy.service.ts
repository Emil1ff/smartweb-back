import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import {
  ApplicationPanelSurfaceType,
  WorkspaceMemberRole,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { RequestContextService } from '@/common/interfaces/request-context.service';

@Injectable()
export class ApplicationPolicyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly context: RequestContextService,
  ) {}

  async require(
    actor: AuthenticatedUser,
    applicationId: string,
    roles?: WorkspaceMemberRole[],
    includeDeleted = false,
  ) {
    return this.requireWhere(
      actor,
      { id: applicationId },
      roles,
      includeDeleted,
    );
  }

  async requireBySlug(
    actor: AuthenticatedUser,
    slug: string,
    roles?: WorkspaceMemberRole[],
    includeDeleted = false,
  ) {
    return this.requireWhere(actor, { slug }, roles, includeDeleted);
  }

  private async requireWhere(
    actor: AuthenticatedUser,
    identity: { id?: string; slug?: string },
    roles?: WorkspaceMemberRole[],
    includeDeleted = false,
  ) {
    const application = await this.prisma.application.findFirst({
      where: {
        ...identity,
        ...(includeDeleted ? {} : { deletedAt: null }),
        workspace: {
          deletedAt: null,
          ...(actor.isRoot
            ? {}
            : {
                memberships: {
                  some: { userId: actor.id, isActive: true },
                },
              }),
        },
      },
      include: {
        workspace: {
          select: {
            id: true,
            name: true,
            memberships: {
              where: { userId: actor.id, isActive: true },
              select: { role: true },
              take: 1,
            },
          },
        },
        panels: {
          where: { surfaceType: ApplicationPanelSurfaceType.DASHBOARD },
          orderBy: [{ order: 'asc' }, { id: 'asc' }],
          include: {
            audienceRoles: {
              include: {
                role: {
                  select: {
                    id: true,
                    name: true,
                    normalizedName: true,
                    isActive: true,
                  },
                },
              },
            },
          },
        },
        draft: true,
        _count: {
          select: {
            pages: {
              where: {
                deletedAt: null,
                panel: {
                  surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
                },
              },
            },
            models: true,
            relations: true,
          },
        },
      },
    });
    if (!application)
      throw new NotFoundException({
        code: 'APPLICATION_NOT_FOUND',
        message: 'Application was not found.',
      });
    const workspaceRole = application.workspace.memberships[0]?.role;
    if (
      !actor.isRoot &&
      roles &&
      (!workspaceRole || !roles.includes(workspaceRole))
    )
      throw new ForbiddenException({
        code: 'APPLICATION_ROLE_REQUIRED',
        message: 'Workspace owner or admin role is required.',
      });
    this.context.setScope({
      workspaceId: application.workspaceId,
      applicationId: application.id,
    });
    return { application, role: actor.isRoot ? 'ROOT' : workspaceRole };
  }
}
