import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  ApplicationPanelMode,
  Prisma,
  WorkspaceMemberRole,
  WorkspaceType,
} from '@prisma/client';
import { randomBytes } from 'crypto';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  buildLocalizedResponse,
  resolveLanguage,
  translateMessage,
  type TranslationKey,
} from '@/common/i18n/translations';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { PrismaService } from '@/database/prisma.service';
import {
  CreateWorkspaceDto,
  ListWorkspacesDto,
  UpdateWorkspaceDto,
  WorkspaceCreateConflictResolution,
} from '@/modules/workspaces/dto/workspace.dto';
import { mapWorkspace } from '@/modules/workspaces/mappers/workspace.mapper';
import { WorkspaceRepository } from '@/modules/workspaces/repositories/workspace.repository';
import { WorkspaceEntitlementService } from '@/modules/billing/services/workspace-entitlement.service';
import { WorkspacePolicyService } from '@/modules/workspaces/services/workspace-policy.service';

@Injectable()
export class WorkspacesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: WorkspaceRepository,
    private readonly policy: WorkspacePolicyService,
    private readonly context: RequestContextService,
    private readonly entitlements: WorkspaceEntitlementService,
  ) {}

  async list(lang: string, actor: AuthenticatedUser, query: ListWorkspacesDto) {
    // Not just the seeded ADMIN role: any custom role Root grants the
    // Workspaces.View permission to (via Access Control) should see the
    // full platform registry too, not just their own memberships.
    const hasPlatformWorkspacesView =
      actor.permissions.includes('Workspaces.View');
    const canViewPlatformRegistry = actor.isRoot || hasPlatformWorkspacesView;
    const rows = await this.repository.listForUser(
      actor.id,
      canViewPlatformRegistry,
      query.includeDeleted,
      query.deletedOnly,
    );
    return this.response(lang, 'workspaces.list.retrieved', {
      workspaces: rows.map((workspace) =>
        mapWorkspace(
          workspace,
          actor.isRoot
            ? 'ROOT'
            : hasPlatformWorkspacesView && workspace.memberships.length === 0
              ? 'PLATFORM_ADMIN'
              : WorkspaceRepository.effectiveRole(false, workspace.memberships),
          workspace.memberships[0] ?? null,
        ),
      ),
    });
  }

  async get(lang: string, actor: AuthenticatedUser, id: string) {
    const { workspace, effectiveRole } = await this.policy.require(
      lang,
      actor,
      id,
    );
    return this.response(lang, 'workspaces.detail.retrieved', {
      workspace: mapWorkspace(
        workspace,
        effectiveRole,
        workspace.memberships[0] ?? null,
      ),
    });
  }

  async create(
    lang: string,
    actor: AuthenticatedUser,
    dto: CreateWorkspaceDto,
  ) {
    const deletedWithSameName = await this.prisma.workspace.findFirst({
      where: {
        deletedAt: { not: null },
        name: { equals: dto.name.trim(), mode: 'insensitive' },
        memberships: {
          some: {
            userId: actor.id,
            role: WorkspaceMemberRole.OWNER,
            isActive: true,
          },
        },
      },
      orderBy: { deletedAt: 'desc' },
      select: {
        id: true,
        name: true,
        slug: true,
        deletedAt: true,
        panelMode: true,
      },
    });
    if (
      deletedWithSameName &&
      dto.conflictResolution === WorkspaceCreateConflictResolution.RESTORE
    )
      return this.restore(lang, actor, deletedWithSameName.id);
    if (
      deletedWithSameName &&
      dto.conflictResolution !== WorkspaceCreateConflictResolution.CREATE_NEW
    )
      throw new ConflictException({
        code: 'WORKSPACE_DELETED_NAME_CONFLICT',
        message: translateMessage(
          'workspaces.error.personal_deleted',
          resolveLanguage(lang),
        ),
        checks: {
          workspaceId: deletedWithSameName.id,
          name: deletedWithSameName.name,
          slug: deletedWithSameName.slug,
          deletedAt: deletedWithSameName.deletedAt,
          panelMode: deletedWithSameName.panelMode,
        },
      });
    const billingAccount = await this.entitlements.requirePersonalAccount(
      actor.id,
    );
    const slug = dto.slug ?? this.generateSlug(dto.name);
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        await this.entitlements.lockBillingAccount(tx, billingAccount.id);
        if (!actor.isRoot) {
          await this.entitlements.assertBillingAccountWorkspaceQuota(
            billingAccount.id,
            tx,
          );
          if (dto.panelMode === ApplicationPanelMode.MULTIPLE)
            await this.entitlements.assertBillingAccountFeatureEnabled(
              billingAccount.id,
              'multi_panel.enabled',
              'MULTI_PANEL_PLAN_REQUIRED',
              'Çoxpanel iş sahəsi yaratmaq üçün SmartWeb planınızı yüksəldin.',
              tx,
            );
        }
        const workspace = await tx.workspace.create({
          data: {
            billingAccountId: billingAccount.id,
            name: dto.name.trim(),
            slug,
            type: dto.type,
            panelMode: dto.panelMode,
            createdBy: actor.id,
            personalOwnerId:
              dto.type === WorkspaceType.PERSONAL ? actor.id : null,
            memberships: {
              create: { userId: actor.id, role: WorkspaceMemberRole.OWNER },
            },
          },
        });
        await tx.auditLog.create({
          data: {
            userId: actor.id,
            workspaceId: workspace.id,
            action: 'WORKSPACE_CREATED',
            resource: 'Workspace',
            resourceId: workspace.id,
            newValue: {
              billingAccountId: billingAccount.id,
              type: dto.type,
              panelMode: dto.panelMode,
              quotaBypassed: actor.isRoot,
            },
            ipAddress: this.context.get()?.ip,
            status: 'SUCCESS',
          },
        });
        await tx.outboxEvent.create({
          data: {
            eventType: 'platform.workspace.created.v1',
            aggregateType: 'Workspace',
            aggregateId: workspace.id,
            payload: {
              workspaceId: workspace.id,
              ownerId: actor.id,
              billingAccountId: billingAccount.id,
              type: dto.type,
              panelMode: dto.panelMode,
              quotaBypassed: actor.isRoot,
            },
          },
        });
        return workspace.id;
      });
      return this.detailWithMessage(lang, actor, id, 'workspaces.created');
    } catch (error) {
      this.rethrowUnique(lang, error);
    }
  }

  async update(
    lang: string,
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateWorkspaceDto,
  ) {
    await this.policy.require(lang, actor, id, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.workspace.updateMany({
        where: { id, version: dto.version, deletedAt: null },
        data: { name: dto.name?.trim(), version: { increment: 1 } },
      });
      if (result.count !== 1) this.versionConflict(lang);
      await this.auditAndEvent(
        tx,
        actor.id,
        id,
        'updated',
        'WORKSPACE_UPDATED',
        {
          changedFields: Object.keys(dto).filter((key) => key !== 'version'),
        },
      );
    });
    return this.detailWithMessage(lang, actor, id, 'workspaces.updated');
  }

  async remove(lang: string, actor: AuthenticatedUser, id: string) {
    await this.policy.require(lang, actor, id, [WorkspaceMemberRole.OWNER]);
    if (Date.now() - actor.authenticatedAt.getTime() > 10 * 60_000)
      throw new ForbiddenException({
        code: 'RECENT_AUTH_REQUIRED',
        message: translateMessage(
          'workspaces.error.recent_auth',
          resolveLanguage(lang),
        ),
      });
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.workspace.updateMany({
        where: { id, deletedAt: null },
        data: {
          deletedAt: now,
          deletedBy: actor.id,
          version: { increment: 1 },
        },
      });
      if (result.count !== 1)
        throw new ConflictException({ code: 'WORKSPACE_ALREADY_DELETED' });
      await this.auditAndEvent(
        tx,
        actor.id,
        id,
        'deleted',
        'WORKSPACE_DELETED',
      );
    });
    return this.response(lang, 'workspaces.deleted', { workspaceId: id });
  }

  async restore(lang: string, actor: AuthenticatedUser, id: string) {
    const { workspace } = await this.policy.require(
      lang,
      actor,
      id,
      [WorkspaceMemberRole.OWNER],
      true,
    );
    if (!workspace.deletedAt)
      throw new ConflictException({
        code: 'WORKSPACE_NOT_DELETED',
        message: translateMessage(
          'workspaces.error.not_deleted',
          resolveLanguage(lang),
        ),
      });
    await this.prisma.$transaction(async (tx) => {
      await this.entitlements.lockBillingAccount(
        tx,
        workspace.billingAccountId,
      );
      await this.lockWorkspace(tx, id);
      if (!actor.isRoot) {
        await this.entitlements.assertBillingAccountWorkspaceQuota(
          workspace.billingAccountId,
          tx,
        );
        if (workspace.panelMode === ApplicationPanelMode.MULTIPLE)
          await this.entitlements.assertBillingAccountFeatureEnabled(
            workspace.billingAccountId,
            'multi_panel.enabled',
            'MULTI_PANEL_PLAN_REQUIRED',
            'Çoxpanel iş sahəsini bərpa etmək üçün SmartWeb planınızı yüksəldin.',
            tx,
          );
      }
      const restored = await tx.workspace.updateMany({
        where: { id, deletedAt: { not: null } },
        data: { deletedAt: null, deletedBy: null, version: { increment: 1 } },
      });
      if (restored.count !== 1)
        throw new ConflictException({
          code: 'WORKSPACE_NOT_DELETED',
          message: translateMessage(
            'workspaces.error.not_deleted',
            resolveLanguage(lang),
          ),
        });
      await this.auditAndEvent(
        tx,
        actor.id,
        id,
        'restored',
        'WORKSPACE_RESTORED',
        {
          billingAccountId: workspace.billingAccountId,
          quotaBypassed: actor.isRoot,
        },
        true,
      );
    });
    return this.detailWithMessage(lang, actor, id, 'workspaces.restored');
  }

  private async detailWithMessage(
    lang: string,
    actor: AuthenticatedUser,
    id: string,
    messageKey: TranslationKey,
  ) {
    const { workspace, effectiveRole } = await this.policy.require(
      lang,
      actor,
      id,
    );
    return this.response(lang, messageKey, {
      workspace: mapWorkspace(
        workspace,
        effectiveRole,
        workspace.memberships[0] ?? null,
      ),
    });
  }

  private async lockWorkspace(tx: Prisma.TransactionClient, id: string) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Workspace" WHERE "id" = ${id}::uuid FOR UPDATE
    `;
    if (!rows.length)
      throw new ConflictException({ code: 'WORKSPACE_CHANGED' });
  }

  private auditAndEvent(
    tx: Prisma.TransactionClient,
    actorId: string,
    workspaceId: string,
    eventAction: string,
    auditAction: string,
    extra: Prisma.InputJsonObject = {},
    includeExtraInAudit = false,
  ) {
    return Promise.all([
      tx.auditLog.create({
        data: {
          userId: actorId,
          workspaceId,
          action: auditAction,
          resource: 'Workspace',
          resourceId: workspaceId,
          newValue:
            includeExtraInAudit && Object.keys(extra).length
              ? extra
              : undefined,
          ipAddress: this.context.get()?.ip,
          status: 'SUCCESS',
        },
      }),
      tx.outboxEvent.create({
        data: {
          eventType: `platform.workspace.${eventAction}.v1`,
          aggregateType: 'Workspace',
          aggregateId: workspaceId,
          payload: { workspaceId, actorId, ...extra },
        },
      }),
    ]);
  }

  private response(
    lang: string,
    messageKey: TranslationKey,
    data: Record<string, unknown>,
  ) {
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey,
      data,
    });
  }

  private generateSlug(name: string): string {
    const base =
      name
        .trim()
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 60) || 'workspace';
    return `${base}-${randomBytes(3).toString('hex')}`;
  }

  private rethrowUnique(lang: string, error: unknown): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    )
      throw new ConflictException({
        code: 'WORKSPACE_SLUG_EXISTS',
        message: translateMessage(
          'workspaces.error.slug_exists',
          resolveLanguage(lang),
        ),
      });
    throw error;
  }

  private versionConflict(lang: string): never {
    throw new ConflictException({
      code: 'WORKSPACE_VERSION_CONFLICT',
      message: translateMessage(
        'workspaces.error.version_conflict',
        resolveLanguage(lang),
      ),
    });
  }
}
