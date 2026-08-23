import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApplicationAccessMode,
  ApplicationMemberRole,
  ApplicationPanelMode,
  ApplicationPanelSurfaceType,
  ApplicationRegistrationMode,
  ApplicationStatus,
  ApplicationType,
  BuilderPageStatus,
  BuilderPageType,
  DomainMappingStatus,
  DomainMappingType,
  DomainTlsStatus,
  Prisma,
  WorkspaceMemberRole,
} from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { WorkspacePolicyService } from '@/modules/workspaces/services/workspace-policy.service';
import {
  CreateApplicationDto,
  ListApplicationsDto,
  UpdateApplicationDto,
} from '@/modules/applications/dto/application.dto';
import { ApplicationPolicyService } from '@/modules/applications/policies/application-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import {
  buildLocalizedResponse,
  resolveLanguage,
  translateMessage,
  type TranslationKey,
} from '@/common/i18n/translations';
import {
  APPLICATION_SYSTEM_PERMISSIONS,
  applicationSystemPages,
} from '@/modules/application-system/constants/application-system.constants';
import { ApplicationCatalogService } from '@/modules/applications/services/application-catalog.service';
import { ApplicationTemplateMaterializerService } from '@/modules/applications/services/application-template-materializer.service';
import { WorkspaceEntitlementService } from '@/modules/billing/services/workspace-entitlement.service';

@Injectable()
export class ApplicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspacePolicy: WorkspacePolicyService,
    private readonly policy: ApplicationPolicyService,
    private readonly mutation: ApplicationMutationService,
    private readonly catalog: ApplicationCatalogService,
    private readonly materializer: ApplicationTemplateMaterializerService,
    private readonly config: ConfigService,
    private readonly entitlements: WorkspaceEntitlementService,
  ) {}

  async list(
    lang: string,
    actor: AuthenticatedUser,
    workspaceId: string,
    query?: ListApplicationsDto,
  ) {
    const { workspace } = await this.workspacePolicy.require(
      lang,
      actor,
      workspaceId,
    );
    const deletedOnly = query?.deletedOnly === true;
    const applications = await this.prisma.application.findMany({
      where: {
        workspaceId,
        ...(deletedOnly
          ? { deletedAt: { not: null } }
          : { deletedAt: null }),
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      include: {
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
    return this.response(lang, 'applications.list.retrieved', {
      workspace: {
        id: workspace.id,
        name: workspace.name,
        slug: workspace.slug,
        panelMode: workspace.panelMode,
      },
      canonicalApplicationId:
        applications.find(
          ({ type, isCanonical }) =>
            type === ApplicationType.DASHBOARD && isCanonical,
        )?.id ?? null,
      legacyApplicationCount: applications.filter(
        ({ type, isCanonical }) =>
          type === ApplicationType.DASHBOARD && !isCanonical,
      ).length,
      applications,
    });
  }

  async get(lang: string, actor: AuthenticatedUser, applicationId: string) {
    const { application, role } = await this.policy.require(
      actor,
      applicationId,
    );
    return this.response(lang, 'applications.detail.retrieved', {
      application,
      membershipRole: role,
    });
  }

  async getBySlug(lang: string, actor: AuthenticatedUser, slug: string) {
    const { application, role } = await this.policy.requireBySlug(
      actor,
      slug,
    );
    return this.response(lang, 'applications.detail.retrieved', {
      application,
      membershipRole: role,
    });
  }

  async create(
    lang: string,
    actor: AuthenticatedUser,
    workspaceId: string,
    dto: CreateApplicationDto,
  ) {
    await this.workspacePolicy.require(lang, actor, workspaceId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
    if (!actor.isRoot) {
      const applicationCount = await this.prisma.application.count({
        where: { workspaceId, deletedAt: null },
      });
      await this.entitlements.assertWithinLimit(
        workspaceId,
        'applications.max',
        applicationCount,
        'APPLICATION_PLAN_LIMIT_REACHED',
        'Plan limitinə çatdınız. Yeni tətbiq üçün planı yüksəldin.',
      );
    }
    const requestedSlug = dto.slug ?? this.slug(dto.name);
    try {
      const applicationId = await this.prisma.$transaction(async (tx) => {
        const workspace = await this.lockWorkspaceTopology(tx, workspaceId);
        const slug = await this.uniqueSlug(tx, requestedSlug);
        const existingCanonical = await tx.application.findFirst({
          where: {
            workspaceId,
            type: ApplicationType.DASHBOARD,
            isCanonical: true,
            deletedAt: null,
          },
          select: { id: true },
        });
        if (existingCanonical)
          throw new ConflictException({
            code: 'WORKSPACE_DASHBOARD_EXISTS',
            message:
              'This workspace already has its canonical dashboard. Create related panels inside that dashboard.',
            applicationId: existingCanonical.id,
          });
        const panelMode = workspace.panelMode;
        if (dto.panelMode && dto.panelMode !== panelMode)
          throw new BadRequestException({
            code: 'WORKSPACE_PANEL_MODE_MISMATCH',
            message:
              'Application panel mode is inherited from the workspace and cannot be overridden.',
          });
        if (
          panelMode === ApplicationPanelMode.MULTIPLE &&
          dto.accessMode &&
          dto.accessMode !== ApplicationAccessMode.RBAC
        )
          throw new BadRequestException({
            code: 'MULTI_PANEL_REQUIRES_RBAC',
            message:
              'Multi-panel workspaces require RBAC and share it across their panels.',
          });
        if (
          panelMode === ApplicationPanelMode.MULTIPLE &&
          dto.registrationMode === ApplicationRegistrationMode.PUBLIC
        )
          throw new BadRequestException({
            code: 'MULTI_PANEL_PUBLIC_REGISTRATION_CONFIGURATION_REQUIRED',
            message:
              'Create the application first, publish its panels, and then select one registration audience role before enabling public registration.',
          });
        const accessMode =
          panelMode === ApplicationPanelMode.MULTIPLE
            ? ApplicationAccessMode.RBAC
            : (dto.accessMode ?? ApplicationAccessMode.SIMPLE);
        const selection = await this.catalog.resolveSelection(
          tx,
          dto.templateKey,
          dto.themeKey,
          dto.theme,
        );
        const application = await tx.application.create({
          data: {
            workspaceId,
            name: dto.name.trim(),
            slug,
            type: ApplicationType.DASHBOARD,
            isCanonical: true,
            visibility: dto.visibility,
            accessMode,
            panelMode,
            registrationMode: dto.registrationMode,
            defaultLanguage: dto.defaultLanguage,
            templateKey: selection.template.key,
            templateVersion: selection.template.version,
            themeKey: selection.theme.key,
            themeVersion: selection.theme.version,
            theme: selection.theme.tokens,
            createdBy: actor.id,
            draft: { create: { updatedBy: actor.id } },
            memberships: {
              create: {
                userId: actor.id,
                role: ApplicationMemberRole.OWNER,
              },
            },
            systemSettings: { create: { updatedBy: actor.id } },
            domains: {
              create: {
                hostname: `${slug}.${this.config.get<string>('domain.platformBaseDomain', 'localhost')}`,
                type: DomainMappingType.PLATFORM,
                status: DomainMappingStatus.ACTIVE,
                tlsStatus: DomainTlsStatus.ACTIVE,
                isPrimary: true,
                verifiedAt: new Date(),
                activatedAt: new Date(),
                createdBy: actor.id,
              },
            },
          },
        });
        if (accessMode === ApplicationAccessMode.RBAC)
          await Promise.all([
            tx.applicationRole.createMany({
              data: [
                {
                  applicationId: application.id,
                  name: 'Application Owner',
                  normalizedName: 'APPLICATION_OWNER',
                  description:
                    'Virtual owner role with application-wide access.',
                  priority: 1000,
                  isSystem: true,
                  isOwner: true,
                },
                {
                  applicationId: application.id,
                  name: 'Application User',
                  normalizedName: 'APPLICATION_USER',
                  description: 'Default role assigned to application users.',
                  isSystem: true,
                  isDefault: true,
                },
              ],
            }),
            tx.applicationPermission.create({
              data: {
                applicationId: application.id,
                ...APPLICATION_SYSTEM_PERMISSIONS.AUDIT_VIEW,
                isSystem: true,
              },
            }),
          ]);
        const panel = await tx.applicationPanel.create({
          data: {
            applicationId: application.id,
            key: 'main',
            name: dto.panelName.trim(),
            slug: 'main',
            layoutType: dto.layoutType,
            surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
            isDefault: true,
            isSystem: true,
          },
        });
        if (accessMode === ApplicationAccessMode.RBAC) {
          const audienceRole =
            panelMode === ApplicationPanelMode.MULTIPLE
              ? await tx.applicationRole.create({
                  data: {
                    applicationId: application.id,
                    name: dto.panelName.trim(),
                    normalizedName: 'PANEL_MAIN',
                    description: `Automatically created audience role for ${dto.panelName.trim()}.`,
                    priority: 100,
                  },
                  select: { id: true },
                })
              : await tx.applicationRole.findFirstOrThrow({
                  where: {
                    applicationId: application.id,
                    isDefault: true,
                    deletedAt: null,
                  },
                  select: { id: true },
                });
          await tx.applicationPanelRole.create({
            data: {
              panelId: panel.id,
              roleId: audienceRole.id,
              assignedBy: actor.id,
            },
          });
        }
        const systemPages = applicationSystemPages(application.accessMode);
        await tx.builderPage.createMany({
          data: systemPages.map((page, order) => ({
            applicationId: application.id,
            panelId: panel.id,
            key: page.isHome ? page.key : `system-${page.key}`,
            name: page.name,
            slug: page.slug,
            type: page.type,
            status: BuilderPageStatus.DRAFT,
            layout: { version: 1, grid: { columns: 12 } },
            presentation: page.binding
              ? { version: 1, systemBinding: page.binding }
              : undefined,
            accessPolicy: page.accessPolicy,
            order,
            isHome: page.isHome ?? false,
            isSystem: page.type === BuilderPageType.SYSTEM,
          })),
        });
        const materialized = await this.materializer.materialize(tx, {
          applicationId: application.id,
          panelId: panel.id,
          actorId: actor.id,
          accessMode: application.accessMode,
          definition: selection.template.definition,
          pageOrderOffset: systemPages.length,
        });
        await this.mutation.audit(tx, {
          actorId: actor.id,
          workspaceId,
          action: 'APPLICATION_CREATED',
          resource: 'Application',
          resourceId: application.id,
          newValue: {
            name: application.name,
            slug,
            type: application.type,
            isCanonical: application.isCanonical,
            panelMode,
            accessMode,
            templateKey: selection.template.key,
            templateVersion: selection.template.version,
            themeKey: selection.theme.key,
            themeVersion: selection.theme.version,
            materialized,
          },
        });
        await this.mutation.event(
          tx,
          'builder.application.created.v1',
          'Application',
          application.id,
          { applicationId: application.id, workspaceId, actorId: actor.id },
        );
        return application.id;
      });
      return this.getWithMessage(
        lang,
        actor,
        applicationId,
        'applications.created',
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const canonical = await this.prisma.application.findFirst({
          where: {
            workspaceId,
            type: ApplicationType.DASHBOARD,
            isCanonical: true,
            deletedAt: null,
          },
          select: { id: true },
        });
        if (canonical)
          throw new ConflictException({
            code: 'WORKSPACE_DASHBOARD_EXISTS',
            message:
              'This workspace already has its canonical dashboard. Create related panels inside that dashboard.',
            applicationId: canonical.id,
          });
        throw new ConflictException({
          code: 'APPLICATION_SLUG_TAKEN',
          message: 'Application slug is already used in this workspace.',
        });
      }
      throw error;
    }
  }

  async update(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: UpdateApplicationDto,
  ) {
    const { application } = await this.policy.require(actor, applicationId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
    // accessMode / registrationMode / slug are intentionally not on UpdateApplicationDto
    // (dedicated endpoints or immutable after create; ValidationPipe forbidNonWhitelisted).
    const { version, theme, themeKey, ...changes } = dto;
    const result = await this.prisma.$transaction(async (tx) => {
      const themeSelection =
        theme !== undefined || themeKey !== undefined
          ? await this.catalog.resolveTheme(
              tx,
              themeKey ?? application.themeKey,
              theme,
            )
          : null;
      const updated = await tx.application.updateMany({
        where: { id: applicationId, version, deletedAt: null },
        data: {
          ...changes,
          ...(themeSelection
            ? {
                themeKey: themeSelection.key,
                themeVersion: themeSelection.version,
                theme: themeSelection.tokens,
              }
            : {}),
          version: { increment: 1 },
        },
      });
      if (!updated.count) return false;
      await tx.applicationDraft.update({
        where: { applicationId },
        data: {
          revision: { increment: 1 },
          updatedBy: actor.id,
          lastValidation: Prisma.JsonNull,
          lastValidatedAt: null,
          lastValidationValid: null,
        },
      });
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        action: 'APPLICATION_UPDATED',
        resource: 'Application',
        resourceId: applicationId,
        newValue: {
          ...changes,
          ...(themeSelection
            ? {
                themeKey: themeSelection.key,
                themeVersion: themeSelection.version,
              }
            : {}),
        },
      });
      await this.mutation.event(
        tx,
        'builder.application.updated.v1',
        'Application',
        applicationId,
        {
          applicationId,
          workspaceId: application.workspaceId,
          actorId: actor.id,
        },
      );
      return true;
    });
    if (!result)
      throw new ConflictException({
        code: 'APPLICATION_VERSION_CONFLICT',
        message: 'Application was changed by another request.',
      });
    return this.getWithMessage(
      lang,
      actor,
      applicationId,
      'applications.updated',
    );
  }

  async remove(lang: string, actor: AuthenticatedUser, applicationId: string) {
    const { application } = await this.policy.require(actor, applicationId, [
      WorkspaceMemberRole.OWNER,
    ]);
    await this.prisma.$transaction(async (tx) => {
      await this.lockWorkspaceTopology(tx, application.workspaceId);
      const deletedAt = new Date();
      await tx.application.update({
        where: { id: applicationId },
        data: { deletedAt, status: ApplicationStatus.ARCHIVED },
      });
      await tx.domainMapping.updateMany({
        where: { applicationId, deletedAt: null },
        data: { status: DomainMappingStatus.SUSPENDED },
      });
      const revokedPreviewTokens = await tx.previewToken.updateMany({
        where: { applicationId, revokedAt: null },
        data: { revokedAt: deletedAt },
      });
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        action: 'APPLICATION_DELETED',
        resource: 'Application',
        resourceId: applicationId,
        newValue: {
          revokedPreviewTokenCount: revokedPreviewTokens.count,
        },
      });
      await this.mutation.event(
        tx,
        'builder.application.deleted.v1',
        'Application',
        applicationId,
        {
          applicationId,
          workspaceId: application.workspaceId,
          actorId: actor.id,
        },
      );
    });
    return this.response(lang, 'applications.deleted', { id: applicationId });
  }

  async restore(lang: string, actor: AuthenticatedUser, applicationId: string) {
    const { application } = await this.policy.require(
      actor,
      applicationId,
      [WorkspaceMemberRole.OWNER],
      true,
    );
    if (!application.deletedAt)
      throw new ConflictException({
        code: 'APPLICATION_NOT_DELETED',
        message: translateMessage(
          'applications.error.not_deleted',
          resolveLanguage(lang),
        ),
      });
    await this.prisma.$transaction(async (tx) => {
      await this.lockWorkspaceTopology(tx, application.workspaceId);
      await tx.application.update({
        where: { id: applicationId },
        data: {
          deletedAt: null,
          status: ApplicationStatus.DRAFT_ONLY,
        },
      });
      // Reverse the blanket suspend performed on soft-delete (minimal restore).
      const resumedDomains = await tx.domainMapping.updateMany({
        where: {
          applicationId,
          deletedAt: null,
          status: DomainMappingStatus.SUSPENDED,
        },
        data: { status: DomainMappingStatus.ACTIVE },
      });
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        action: 'APPLICATION_RESTORED',
        resource: 'Application',
        resourceId: applicationId,
        newValue: {
          status: ApplicationStatus.DRAFT_ONLY,
          resumedDomainCount: resumedDomains.count,
        },
      });
      await this.mutation.event(
        tx,
        'builder.application.restored.v1',
        'Application',
        applicationId,
        {
          applicationId,
          workspaceId: application.workspaceId,
          actorId: actor.id,
        },
      );
    });
    return this.getWithMessage(
      lang,
      actor,
      applicationId,
      'applications.restored',
    );
  }

  private async getWithMessage(
    lang: string,
    actor: AuthenticatedUser,
    id: string,
    messageKey: TranslationKey,
  ) {
    const { application, role } = await this.policy.require(actor, id);
    return this.response(lang, messageKey, {
      application,
      membershipRole: role,
    });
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
      domain: 'dashboard-builder',
    });
  }

  private async lockWorkspaceTopology(
    tx: Prisma.TransactionClient,
    workspaceId: string,
  ) {
    const locked = await tx.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT "id" FROM "Workspace" WHERE "id" = ${workspaceId}::uuid AND "deletedAt" IS NULL FOR UPDATE`,
    );
    if (!locked.length)
      throw new NotFoundException({
        code: 'WORKSPACE_NOT_FOUND',
        message: 'Workspace was not found.',
      });
    return tx.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
      select: { id: true, panelMode: true },
    });
  }

  private slug(value: string) {
    const base = value
      .trim()
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 64);
    if (!base)
      throw new NotFoundException({
        code: 'APPLICATION_SLUG_INVALID',
        message: 'Application name cannot produce a valid slug.',
      });
    return base;
  }

  private async uniqueSlug(
    tx: Prisma.TransactionClient,
    requestedSlug: string,
  ) {
    const base = this.slug(requestedSlug);
    const existing = await tx.application.findUnique({
      where: { slug: base },
      select: { id: true },
    });
    if (!existing) return base;
    return `${base.slice(0, 57)}-${Math.random().toString(36).slice(2, 8)}`;
  }
}
