import type { Prisma, WorkspaceMemberRole } from '@prisma/client';

export const workspaceSummaryInclude = {
  _count: { select: { memberships: { where: { isActive: true } } } },
} satisfies Prisma.WorkspaceInclude;

export type WorkspaceSummaryRecord = Prisma.WorkspaceGetPayload<{
  include: typeof workspaceSummaryInclude;
}>;

export type CurrentWorkspaceMembership = {
  id: string;
  role: WorkspaceMemberRole;
  version: number;
};

export function mapWorkspace(
  workspace: WorkspaceSummaryRecord,
  membershipRole: WorkspaceMemberRole | 'ROOT' | 'PLATFORM_ADMIN',
  currentMembership: CurrentWorkspaceMembership | null = null,
) {
  return {
    id: workspace.id,
    name: workspace.name,
    slug: workspace.slug,
    type: workspace.type,
    panelMode: workspace.panelMode,
    commerceEnabled: workspace.commerceEnabled,
    version: workspace.version,
    membershipRole,
    currentMembership,
    memberCount: workspace._count.memberships,
    createdBy: workspace.createdBy,
    createdAt: workspace.createdAt,
    updatedAt: workspace.updatedAt,
    deletedAt: workspace.deletedAt,
  };
}
