import { Injectable } from '@nestjs/common';
import { WorkspaceMemberRole } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import { workspaceSummaryInclude } from '@/modules/workspaces/mappers/workspace.mapper';

@Injectable()
export class WorkspaceRepository {
  constructor(private readonly prisma: PrismaService) {}

  listForUser(
    userId: string,
    isRoot: boolean,
    includeDeleted: boolean,
    deletedOnly = false,
  ) {
    return this.prisma.workspace.findMany({
      where: {
        ...(deletedOnly
          ? { deletedAt: { not: null } }
          : includeDeleted
            ? {}
            : { deletedAt: null }),
        ...(isRoot
          ? {}
          : { memberships: { some: { userId, isActive: true } } }),
      },
      include: {
        ...workspaceSummaryInclude,
        memberships: {
          where: { userId, isActive: true },
          select: { id: true, role: true, version: true },
          take: 1,
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
  }

  findAccessible(
    userId: string,
    isRoot: boolean,
    id: string,
    includeDeleted = false,
  ) {
    return this.prisma.workspace.findFirst({
      where: {
        id,
        ...(includeDeleted ? {} : { deletedAt: null }),
        ...(isRoot
          ? {}
          : { memberships: { some: { userId, isActive: true } } }),
      },
      include: {
        ...workspaceSummaryInclude,
        memberships: {
          where: { userId, isActive: true },
          select: { id: true, role: true, version: true },
          take: 1,
        },
      },
    });
  }

  static effectiveRole(
    isRoot: boolean,
    memberships: { role: WorkspaceMemberRole }[],
  ): WorkspaceMemberRole | 'ROOT' {
    return isRoot
      ? 'ROOT'
      : (memberships[0]?.role ?? WorkspaceMemberRole.MEMBER);
  }
}
