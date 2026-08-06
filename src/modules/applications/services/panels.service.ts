import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApplicationAccessMode,
  ApplicationCapabilityStatus,
  ApplicationPanelMode,
  ApplicationPanelSurfaceType,
  BuilderPageStatus,
  Prisma,
  WorkspaceMemberRole,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  CreatePanelDto,
  ReplacePanelAudienceRolesDto,
  UpdatePanelDto,
} from '@/modules/applications/dto/panel.dto';
import { ApplicationPolicyService } from '@/modules/applications/policies/application-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { applicationSystemPages } from '@/modules/application-system/constants/application-system.constants';
import { isReservedLandingPanelIdentifier } from '@/modules/builder/constants/reserved-identifiers.constants';
import { WorkspaceEntitlementService } from '@/modules/billing/services/workspace-entitlement.service';

@Injectable()
export class PanelsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ApplicationPolicyService,
    private readonly mutation: ApplicationMutationService,
    private readonly entitlements: WorkspaceEntitlementService,
  ) {}

  async list(lang: string, actor: AuthenticatedUser, applicationId: string) {
    await this.policy.require(actor, applicationId);
    const panels = await this.prisma.applicationPanel.findMany({
      where: {
        applicationId,
        surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
      },
      orderBy: [{ order: 'asc' }, { id: 'asc' }],
      include: {
        _count: { select: { pages: { where: { deletedAt: null } } } },
        audienceRoles: {
          include: {
            role: {
              select: {
                id: true,
                name: true,
                priority: true,
                isDefault: true,
                isActive: true,
              },
            },
          },
        },
      },
    });
    return this.response(lang, 'builder.panels.retrieved', { panels });
  }

  async create(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: CreatePanelDto,
  ) {
    const { application } = await this.policy.require(actor, applicationId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
    if (
      application.panelMode !== ApplicationPanelMode.MULTIPLE ||
      application.accessMode !== ApplicationAccessMode.RBAC
    )
      throw new BadRequestException({
        code: 'ADDITIONAL_PANEL_NOT_ALLOWED',
        message: 'Additional panels require a multi-panel RBAC application.',
      });
    const slug = dto.slug ?? dto.key.replace(/_/g, '-');
    if (isReservedLandingPanelIdentifier(dto.key, slug))
      throw new BadRequestException({
        code: 'PANEL_IDENTIFIER_RESERVED',
        message: 'This panel key or slug is reserved for an internal surface.',
      });
    if (!actor.isRoot) {
      const dashboardPanels = await this.prisma.applicationPanel.count({
        where: {
          applicationId,
          surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
          isActive: true,
        },
      });
      await this.entitlements.assertWithinLimit(
        application.workspaceId,
        'application_panels.max',
        dashboardPanels,
        'PANEL_PLAN_LIMIT_REACHED',
        'Cari planda panel limiti bitib. Əlavə panel üçün planı yüksəldin.',
      );
    }
    try {
      const panel = await this.prisma.$transaction(async (tx) => {
        if (dto.isDefault)
          await tx.applicationPanel.updateMany({
            where: {
              applicationId,
              surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
              isDefault: true,
            },
            data: { isDefault: false },
          });
        const order = await tx.applicationPanel.count({
          where: {
            applicationId,
            surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
          },
        });
        const created = await tx.applicationPanel.create({
          data: {
            applicationId,
            key: dto.key,
            name: dto.name.trim(),
            slug,
            surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
            layoutType: dto.layoutType,
            isDefault: dto.isDefault,
            themeOverride: dto.themeOverride as
              Prisma.InputJsonValue | undefined,
            accessPolicy: dto.accessPolicy as Prisma.InputJsonValue | undefined,
            order,
          },
        });
        const audienceRole = await tx.applicationRole.create({
          data: {
            applicationId,
            name: dto.name.trim(),
            normalizedName: `PANEL_${dto.key.toLocaleUpperCase('en-US')}`,
            description: `Automatically created audience role for ${dto.name.trim()}.`,
            priority: 100,
          },
          select: { id: true },
        });
        await tx.applicationPanelRole.create({
          data: {
            panelId: created.id,
            roleId: audienceRole.id,
            assignedBy: actor.id,
          },
        });
        const templates = applicationSystemPages(application.accessMode);
        await tx.builderPage.createMany({
          data: templates.map((page, index) => ({
            applicationId,
            panelId: created.id,
            key: `${dto.key}_${page.key}`,
            name: page.name,
            slug: page.slug,
            type: page.type,
            status: BuilderPageStatus.DRAFT,
            layout: { version: 1, grid: { columns: 12 } },
            presentation: page.binding
              ? { version: 1, systemBinding: page.binding }
              : undefined,
            accessPolicy: page.accessPolicy,
            order: index,
            isHome: page.isHome ?? false,
            isSystem: page.type === 'SYSTEM',
          })),
        });
        await this.mutation.touchDraft(tx, applicationId, actor.id);
        await this.mutation.audit(tx, {
          actorId: actor.id,
          workspaceId: application.workspaceId,
          action: 'APPLICATION_PANEL_CREATED',
          resource: 'ApplicationPanel',
          resourceId: created.id,
          newValue: { key: created.key, slug: created.slug },
        });
        await this.mutation.event(
          tx,
          'builder.panel.created.v1',
          'ApplicationPanel',
          created.id,
          {
            applicationId,
            workspaceId: application.workspaceId,
            actorId: actor.id,
          },
        );
        return tx.applicationPanel.findUniqueOrThrow({
          where: { id: created.id },
          include: {
            audienceRoles: {
              include: { role: true },
            },
          },
        });
      });
      return this.response(lang, 'builder.panel.created', { panel });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException({
          code: 'PANEL_KEY_OR_SLUG_TAKEN',
          message: 'Panel key or slug is already used.',
        });
      throw error;
    }
  }

  async update(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    panelId: string,
    dto: UpdatePanelDto,
  ) {
    const { application } = await this.policy.require(actor, applicationId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
    const current = await this.prisma.applicationPanel.findFirst({
      where: {
        id: panelId,
        applicationId,
        surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
      },
    });
    if (!current)
      throw new BadRequestException({
        code: 'PANEL_NOT_FOUND',
        message: 'Panel was not found.',
      });
    if (dto.isActive === false) {
      const activeCount = await this.prisma.applicationPanel.count({
        where: {
          applicationId,
          surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
          isActive: true,
        },
      });
      if (activeCount <= 1 || current.isDefault)
        throw new BadRequestException({
          code: 'LAST_OR_DEFAULT_PANEL',
          message: 'The last active or default panel cannot be disabled.',
        });
    }
    const { version, ...changes } = dto;
    const panel = await this.prisma.$transaction(async (tx) => {
      await this.lockApplication(tx, applicationId);
      if (changes.isActive === false) {
        const capabilityBindingCount =
          await tx.applicationCapabilityPanel.count({
            where: {
              applicationId,
              panelId,
              capability: {
                status: { not: ApplicationCapabilityStatus.UNINSTALLED },
              },
            },
          });
        if (capabilityBindingCount)
          throw new ConflictException({
            code: 'APPLICATION_PANEL_CAPABILITY_BINDING_IN_USE',
            message:
              'A panel used by an installed application capability cannot be deleted or deactivated.',
          });
      }
      if (changes.isDefault)
        await tx.applicationPanel.updateMany({
          where: {
            applicationId,
            surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
            isDefault: true,
            id: { not: panelId },
          },
          data: { isDefault: false },
        });
      const result = await tx.applicationPanel.updateMany({
        where: {
          id: panelId,
          applicationId,
          surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
          version,
        },
        data: {
          ...changes,
          themeOverride: changes.themeOverride as
            Prisma.InputJsonValue | undefined,
          accessPolicy: changes.accessPolicy as
            Prisma.InputJsonValue | undefined,
          version: { increment: 1 },
        },
      });
      if (!result.count)
        throw new ConflictException({
          code: 'PANEL_VERSION_CONFLICT',
          message: 'Panel was changed by another request.',
        });
      await this.mutation.touchDraft(tx, applicationId, actor.id);
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        action: 'APPLICATION_PANEL_UPDATED',
        resource: 'ApplicationPanel',
        resourceId: panelId,
      });
      await this.mutation.event(
        tx,
        'builder.panel.updated.v1',
        'ApplicationPanel',
        panelId,
        {
          applicationId,
          workspaceId: application.workspaceId,
          actorId: actor.id,
        },
      );
      return tx.applicationPanel.findUniqueOrThrow({ where: { id: panelId } });
    });
    return this.response(lang, 'builder.panel.updated', { panel });
  }

  async replaceAudienceRoles(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    panelId: string,
    dto: ReplacePanelAudienceRolesDto,
  ) {
    const { application } = await this.policy.require(actor, applicationId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
    if (application.accessMode !== ApplicationAccessMode.RBAC)
      throw new BadRequestException({
        code: 'PANEL_AUDIENCE_REQUIRES_RBAC',
        message: 'Panel audience roles require RBAC access mode.',
      });
    const panel = await this.prisma.applicationPanel.findFirst({
      where: {
        id: panelId,
        applicationId,
        surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
      },
      select: { id: true },
    });
    if (!panel)
      throw new BadRequestException({
        code: 'PANEL_NOT_FOUND',
        message: 'Panel was not found.',
      });
    const roles = await this.prisma.applicationRole.findMany({
      where: {
        id: { in: dto.roleIds },
        applicationId,
        isOwner: false,
        ...(application.panelMode === ApplicationPanelMode.MULTIPLE
          ? { isDefault: false }
          : {}),
        isActive: true,
        deletedAt: null,
      },
      select: { id: true },
    });
    if (roles.length !== dto.roleIds.length)
      throw new BadRequestException({
        code: 'PANEL_AUDIENCE_ROLE_INVALID',
        message:
          'Every audience role must be active and non-owner; default roles cannot be multi-panel audiences.',
      });
    const updated = await this.prisma.$transaction(async (tx) => {
      const version = await tx.applicationPanel.updateMany({
        where: {
          id: panelId,
          applicationId,
          surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
          version: dto.version,
        },
        data: { version: { increment: 1 } },
      });
      if (!version.count)
        throw new ConflictException({
          code: 'PANEL_VERSION_CONFLICT',
          message: 'Panel was changed by another request.',
        });
      await tx.applicationPanelRole.deleteMany({ where: { panelId } });
      await tx.applicationPanelRole.createMany({
        data: dto.roleIds.map((roleId) => ({
          panelId,
          roleId,
          assignedBy: actor.id,
        })),
      });
      await this.mutation.touchDraft(tx, applicationId, actor.id);
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        action: 'APPLICATION_PANEL_AUDIENCE_UPDATED',
        resource: 'ApplicationPanel',
        resourceId: panelId,
        newValue: { roleIds: dto.roleIds },
      });
      await this.mutation.event(
        tx,
        'builder.panel.audience.updated.v1',
        'ApplicationPanel',
        panelId,
        {
          applicationId,
          workspaceId: application.workspaceId,
          actorId: actor.id,
          roleIds: dto.roleIds,
        },
      );
      return tx.applicationPanel.findUniqueOrThrow({
        where: { id: panelId },
        include: { audienceRoles: { include: { role: true } } },
      });
    });
    return this.response(lang, 'builder.panel.updated', { panel: updated });
  }

  private async lockApplication(
    tx: Prisma.TransactionClient,
    applicationId: string,
  ) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Application"
      WHERE "id" = ${applicationId}::uuid AND "deletedAt" IS NULL
      FOR UPDATE
    `;
    if (!rows.length)
      throw new NotFoundException({
        code: 'APPLICATION_NOT_FOUND',
        message: 'Application was not found.',
      });
  }

  private response(
    lang: string,
    messageKey: Parameters<typeof buildLocalizedResponse>[1]['messageKey'],
    data: Record<string, unknown>,
  ) {
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey,
      data,
      domain: 'dashboard-builder',
    });
  }
}
