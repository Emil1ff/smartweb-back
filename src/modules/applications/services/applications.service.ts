import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApplicationAccessMode,
  ApplicationMemberRole,
  ApplicationPanelMode,
  ApplicationPanelSurfaceType,
  ApplicationRegistrationMode,
  ApplicationStatus,
  ApplicationSuspensionSource,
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
  ApplicationLifecycleDto,
  ApplicationVersionDto,
  CreateApplicationDto,
  ListApplicationsDto,
  PlatformApplicationReactivationDto,
  PlatformApplicationSuspensionDto,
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

const APPLICATION_RESTORE_GRACE_MS = 30 * 24 * 60 * 60 * 1000;

const OWNER_LIFECYCLE_TRANSITIONS = new Map<
  ApplicationStatus,
  ReadonlySet<ApplicationStatus>
>([
  [ApplicationStatus.DRAFT_ONLY, new Set([ApplicationStatus.ARCHIVED])],
  [
    ApplicationStatus.ACTIVE,
    new Set([ApplicationStatus.MAINTENANCE, ApplicationStatus.ARCHIVED]),
  ],
  [
    ApplicationStatus.MAINTENANCE,
    new Set([ApplicationStatus.ACTIVE, ApplicationStatus.ARCHIVED]),
  ],
  [
    ApplicationStatus.ARCHIVED,
    new Set([ApplicationStatus.DRAFT_ONLY, ApplicationStatus.ACTIVE]),
  ],
  [ApplicationStatus.SUSPENDED, new Set()],
]);

type LockedApplicationLifecycle = {
  id: string;
  workspaceId: string;
  status: ApplicationStatus;
  version: number;
  publishedVersion: number;
  deletedAt: Date | null;
  deletedBy: string | null;
  suspendedAt: Date | null;
  suspendedBy: string | null;
  suspensionSource: ApplicationSuspensionSource | null;
  suspensionReasonCode: string | null;
  statusBeforeSuspension: ApplicationStatus | null;
  statusBeforeDeletion: ApplicationStatus | null;
};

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
    const { workspace, effectiveRole } = await this.workspacePolicy.require(
      lang,
      actor,
      workspaceId,
    );
    const deletedOnly = query?.deletedOnly === true;
    const applications = await this.prisma.application.findMany({
      where: {
        workspaceId,
        ...(deletedOnly ? { deletedAt: { not: null } } : { deletedAt: null }),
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
      applications: applications.map((application) =>
        this.applicationView(application, actor, effectiveRole),
      ),
    });
  }

  async get(lang: string, actor: AuthenticatedUser, applicationId: string) {
    const { application, role } = await this.policy.require(
      actor,
      applicationId,
    );
    return this.response(lang, 'applications.detail.retrieved', {
      application: this.applicationView(application, actor, role),
      membershipRole: role,
    });
  }

  async getBySlug(lang: string, actor: AuthenticatedUser, slug: string) {
    const { application, role } = await this.policy.requireBySlug(actor, slug);
    return this.response(lang, 'applications.detail.retrieved', {
      application: this.applicationView(application, actor, role),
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
    if (application.status === ApplicationStatus.SUSPENDED)
      throw new ConflictException({
        code: 'APPLICATION_PLATFORM_SUSPENDED',
        message:
          'Application settings cannot be changed while a platform suspension is active.',
        suspensionSource: application.suspensionSource,
      });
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
        where: {
          id: applicationId,
          version,
          deletedAt: null,
          status: { not: ApplicationStatus.SUSPENDED },
        },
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

  async transitionLifecycle(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: ApplicationLifecycleDto,
  ) {
    const { application } = await this.policy.require(actor, applicationId, [
      WorkspaceMemberRole.OWNER,
    ]);
    await this.prisma.$transaction(async (tx) => {
      const current = await this.lockApplicationLifecycle(tx, applicationId);
      this.assertVersion(current, dto.version);
      if (current.deletedAt)
        throw new ConflictException({ code: 'APPLICATION_DELETED' });
      if (current.status === ApplicationStatus.SUSPENDED)
        throw new ConflictException({
          code: 'APPLICATION_PLATFORM_SUSPENDED',
          message:
            'A platform suspension can be released only by the platform authority that created it.',
        });
      const legalTargets = OWNER_LIFECYCLE_TRANSITIONS.get(current.status);
      if (!legalTargets?.has(dto.status))
        throw new ConflictException({
          code: 'APPLICATION_STATUS_TRANSITION_INVALID',
          message: `Application cannot transition from ${current.status} to ${dto.status}.`,
        });
      if (
        current.status === ApplicationStatus.ARCHIVED &&
        ((dto.status === ApplicationStatus.ACTIVE &&
          current.publishedVersion < 1) ||
          (dto.status === ApplicationStatus.DRAFT_ONLY &&
            current.publishedVersion > 0))
      )
        throw new ConflictException({
          code: 'APPLICATION_ARCHIVE_RESTORE_TARGET_INVALID',
          message:
            current.publishedVersion > 0
              ? 'A published archived application must return to ACTIVE.'
              : 'An unpublished archived application must return to DRAFT_ONLY.',
        });
      const changed = await tx.application.updateMany({
        where: {
          id: applicationId,
          version: dto.version,
          deletedAt: null,
          status: current.status,
        },
        data: { status: dto.status, version: { increment: 1 } },
      });
      if (changed.count !== 1) this.versionConflict();
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        applicationId,
        action: 'APPLICATION_LIFECYCLE_CHANGED',
        resource: 'Application',
        resourceId: applicationId,
        oldValue: { status: current.status, version: current.version },
        newValue: { status: dto.status, version: current.version + 1 },
      });
      await this.mutation.event(
        tx,
        'builder.application.lifecycle_changed.v1',
        'Application',
        applicationId,
        {
          applicationId,
          workspaceId: application.workspaceId,
          actorId: actor.id,
          previousStatus: current.status,
          status: dto.status,
          version: current.version + 1,
        },
      );
    });
    return this.getWithMessage(
      lang,
      actor,
      applicationId,
      'applications.lifecycle.updated',
    );
  }

  async remove(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: ApplicationVersionDto,
  ) {
    const { application } = await this.policy.require(actor, applicationId, [
      WorkspaceMemberRole.OWNER,
    ]);
    this.assertRecentAuth(actor);
    await this.prisma.$transaction(async (tx) => {
      const current = await this.lockApplicationLifecycle(tx, applicationId);
      this.assertVersion(current, dto.version);
      if (current.deletedAt)
        throw new ConflictException({ code: 'APPLICATION_ALREADY_DELETED' });
      if (current.status === ApplicationStatus.SUSPENDED)
        throw new ConflictException({
          code: 'APPLICATION_PLATFORM_SUSPENDED',
          message:
            'A suspended application must be remediated by its suspension authority before deletion.',
          suspensionSource: current.suspensionSource,
        });
      const deletedAt = new Date();
      const deleted = await tx.application.updateMany({
        where: { id: applicationId, version: dto.version, deletedAt: null },
        data: {
          deletedAt,
          deletedBy: actor.id,
          statusBeforeDeletion: current.status,
          version: { increment: 1 },
        },
      });
      if (deleted.count !== 1) this.versionConflict();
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
        oldValue: {
          status: current.status,
          version: current.version,
          deletedAt: null,
        },
        newValue: {
          status: current.status,
          version: current.version + 1,
          deletedAt: deletedAt.toISOString(),
          deletedBy: actor.id,
          statusBeforeDeletion: current.status,
          domainStatePreserved: true,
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
          statusBeforeDeletion: current.status,
          version: current.version + 1,
          domainStatePreserved: true,
          revokedPreviewTokenCount: revokedPreviewTokens.count,
        },
      );
    });
    return this.getWithMessage(
      lang,
      actor,
      applicationId,
      'applications.deleted',
      true,
    );
  }

  async restore(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: ApplicationVersionDto,
  ) {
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
    this.assertRecentAuth(actor);
    try {
      await this.prisma.$transaction(async (tx) => {
        if (
          application.type === ApplicationType.DASHBOARD &&
          application.isCanonical
        ) {
          await this.lockWorkspaceTopology(tx, application.workspaceId);
          const existingCanonical = await tx.application.findFirst({
            where: {
              id: { not: applicationId },
              workspaceId: application.workspaceId,
              type: application.type,
              isCanonical: true,
              deletedAt: null,
            },
            select: { id: true },
          });
          if (existingCanonical) this.canonicalConflict(existingCanonical.id);
        }
        const current = await this.lockApplicationLifecycle(tx, applicationId);
        this.assertVersion(current, dto.version);
        if (!current.deletedAt)
          throw new ConflictException({ code: 'APPLICATION_NOT_DELETED' });
        const restoreDeadline = new Date(
          current.deletedAt.getTime() + APPLICATION_RESTORE_GRACE_MS,
        );
        if (restoreDeadline <= new Date())
          throw new GoneException({
            code: 'APPLICATION_RESTORE_WINDOW_EXPIRED',
            message: 'The 30-day application restore window has expired.',
            restoreDeadline,
          });
        if (!current.statusBeforeDeletion)
          throw new ConflictException({
            code: 'APPLICATION_DELETE_STATE_INVALID',
            message: 'The deleted application has no restorable prior status.',
          });
        const restored = await tx.application.updateMany({
          where: {
            id: applicationId,
            version: dto.version,
            deletedAt: current.deletedAt,
          },
          data: {
            deletedAt: null,
            deletedBy: null,
            status: current.statusBeforeDeletion,
            statusBeforeDeletion: null,
            version: { increment: 1 },
          },
        });
        if (restored.count !== 1) this.versionConflict();
        await this.mutation.audit(tx, {
          actorId: actor.id,
          workspaceId: application.workspaceId,
          action: 'APPLICATION_RESTORED',
          resource: 'Application',
          resourceId: applicationId,
          oldValue: {
            status: current.status,
            version: current.version,
            deletedAt: current.deletedAt.toISOString(),
            deletedBy: current.deletedBy,
            statusBeforeDeletion: current.statusBeforeDeletion,
          },
          newValue: {
            status: current.statusBeforeDeletion,
            version: current.version + 1,
            deletedAt: null,
            domainStatePreserved: true,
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
            restoredStatus: current.statusBeforeDeletion,
            version: current.version + 1,
            domainStatePreserved: true,
          },
        );
      });
    } catch (error) {
      if (
        application.type === ApplicationType.DASHBOARD &&
        application.isCanonical &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        this.canonicalConflict();
      throw error;
    }
    return this.getWithMessage(
      lang,
      actor,
      applicationId,
      'applications.restored',
    );
  }

  async platformList(lang: string, actor: AuthenticatedUser) {
    this.requireRoot(actor);
    const applications = await this.prisma.application.findMany({
      include: {
        workspace: { select: { id: true, name: true, slug: true } },
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      take: 200,
    });
    return this.response(lang, 'applications.platform.list.retrieved', {
      applications: applications.map((application) =>
        this.applicationView(application, actor, 'ROOT', 'PLATFORM'),
      ),
    });
  }

  async platformSuspend(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: PlatformApplicationSuspensionDto,
  ) {
    this.requireRoot(actor);
    this.assertRecentAuth(actor);
    const { application } = await this.policy.require(actor, applicationId);
    await this.prisma.$transaction(async (tx) => {
      const current = await this.lockApplicationLifecycle(tx, applicationId);
      this.assertVersion(current, dto.version);
      if (current.deletedAt)
        throw new ConflictException({ code: 'APPLICATION_DELETED' });
      if (current.status === ApplicationStatus.SUSPENDED)
        throw new ConflictException({
          code: 'APPLICATION_ALREADY_SUSPENDED',
          message: 'Application already has an active suspension.',
          suspensionSource: current.suspensionSource,
        });
      const suspendedAt = new Date();
      const suspended = await tx.application.updateMany({
        where: {
          id: applicationId,
          version: dto.version,
          deletedAt: null,
          status: current.status,
        },
        data: {
          status: ApplicationStatus.SUSPENDED,
          suspendedAt,
          suspendedBy: actor.id,
          suspensionSource: ApplicationSuspensionSource.PLATFORM_OPERATOR,
          suspensionReasonCode: dto.reasonCode,
          statusBeforeSuspension: current.status,
          version: { increment: 1 },
        },
      });
      if (suspended.count !== 1) this.versionConflict();
      const revokedPreviewTokens = await tx.previewToken.updateMany({
        where: { applicationId, revokedAt: null },
        data: { revokedAt: suspendedAt },
      });
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        applicationId,
        action: 'APPLICATION_PLATFORM_SUSPENDED',
        resource: 'Application',
        resourceId: applicationId,
        oldValue: { status: current.status, version: current.version },
        newValue: {
          status: ApplicationStatus.SUSPENDED,
          version: current.version + 1,
          suspensionSource: ApplicationSuspensionSource.PLATFORM_OPERATOR,
          suspensionReasonCode: dto.reasonCode,
          statusBeforeSuspension: current.status,
          revokedPreviewTokenCount: revokedPreviewTokens.count,
        },
      });
      await this.mutation.event(
        tx,
        'platform.application.suspended.v1',
        'Application',
        applicationId,
        {
          applicationId,
          workspaceId: application.workspaceId,
          actorId: actor.id,
          version: current.version + 1,
          source: ApplicationSuspensionSource.PLATFORM_OPERATOR,
          reasonCode: dto.reasonCode,
          previousStatus: current.status,
          revokedPreviewTokenCount: revokedPreviewTokens.count,
        },
      );
    });
    return this.getWithMessage(
      lang,
      actor,
      applicationId,
      'applications.suspended',
      false,
      'PLATFORM',
    );
  }

  async platformReactivate(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: PlatformApplicationReactivationDto,
  ) {
    this.requireRoot(actor);
    this.assertRecentAuth(actor);
    const { application } = await this.policy.require(actor, applicationId);
    await this.prisma.$transaction(async (tx) => {
      const current = await this.lockApplicationLifecycle(tx, applicationId);
      this.assertVersion(current, dto.version);
      if (
        current.status !== ApplicationStatus.SUSPENDED ||
        current.suspensionSource !==
          ApplicationSuspensionSource.PLATFORM_OPERATOR ||
        !current.statusBeforeSuspension
      )
        throw new ConflictException({
          code: 'APPLICATION_SUSPENSION_SOURCE_MISMATCH',
          message:
            'Only a PLATFORM_OPERATOR suspension can be released by this endpoint.',
          suspensionSource: current.suspensionSource,
        });
      const restoredStatus = current.statusBeforeSuspension;
      const reactivated = await tx.application.updateMany({
        where: {
          id: applicationId,
          version: dto.version,
          deletedAt: null,
          status: ApplicationStatus.SUSPENDED,
          suspensionSource: ApplicationSuspensionSource.PLATFORM_OPERATOR,
        },
        data: {
          status: restoredStatus,
          suspendedAt: null,
          suspendedBy: null,
          suspensionSource: null,
          suspensionReasonCode: null,
          statusBeforeSuspension: null,
          version: { increment: 1 },
        },
      });
      if (reactivated.count !== 1) this.versionConflict();
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        applicationId,
        action: 'APPLICATION_PLATFORM_REACTIVATED',
        resource: 'Application',
        resourceId: applicationId,
        oldValue: {
          status: current.status,
          version: current.version,
          suspensionSource: current.suspensionSource,
          suspensionReasonCode: current.suspensionReasonCode,
          statusBeforeSuspension: restoredStatus,
        },
        newValue: {
          status: restoredStatus,
          version: current.version + 1,
        },
      });
      await this.mutation.event(
        tx,
        'platform.application.reactivated.v1',
        'Application',
        applicationId,
        {
          applicationId,
          workspaceId: application.workspaceId,
          actorId: actor.id,
          version: current.version + 1,
          restoredStatus,
          releasedSource: ApplicationSuspensionSource.PLATFORM_OPERATOR,
        },
      );
    });
    return this.getWithMessage(
      lang,
      actor,
      applicationId,
      'applications.reactivated',
      false,
      'PLATFORM',
    );
  }

  private async getWithMessage(
    lang: string,
    actor: AuthenticatedUser,
    id: string,
    messageKey: TranslationKey,
    includeDeleted = false,
    audience: 'TENANT' | 'PLATFORM' = 'TENANT',
  ) {
    const { application, role } = await this.policy.require(
      actor,
      id,
      undefined,
      includeDeleted,
    );
    return this.response(lang, messageKey, {
      application: this.applicationView(application, actor, role, audience),
      membershipRole: role,
    });
  }

  private async lockApplicationLifecycle(
    tx: Prisma.TransactionClient,
    applicationId: string,
  ) {
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`${applicationId}:lifecycle`}))`,
    );
    const rows = await tx.$queryRaw<LockedApplicationLifecycle[]>(
      Prisma.sql`
        SELECT
          "id", "workspaceId", "status", "version", "publishedVersion",
          "deletedAt", "deletedBy", "suspendedAt", "suspendedBy",
          "suspensionSource", "suspensionReasonCode",
          "statusBeforeSuspension", "statusBeforeDeletion"
        FROM "Application"
        WHERE "id" = ${applicationId}::uuid
        FOR UPDATE
      `,
    );
    const application = rows[0];
    if (!application)
      throw new NotFoundException({
        code: 'APPLICATION_NOT_FOUND',
        message: 'Application was not found.',
      });
    return application;
  }

  private assertVersion(
    application: Pick<LockedApplicationLifecycle, 'version'>,
    expectedVersion: number,
  ) {
    if (application.version !== expectedVersion) this.versionConflict();
  }

  private versionConflict(): never {
    throw new ConflictException({
      code: 'APPLICATION_VERSION_CONFLICT',
      message: 'Application was changed by another request.',
    });
  }

  private canonicalConflict(applicationId?: string): never {
    throw new ConflictException({
      code: 'WORKSPACE_DASHBOARD_EXISTS',
      message:
        'This workspace already has its canonical dashboard. Restore is not allowed until that conflict is resolved.',
      ...(applicationId ? { applicationId } : {}),
    });
  }

  private assertRecentAuth(actor: AuthenticatedUser) {
    const configuredSeconds = Number(
      this.config.get<string>('TWO_FACTOR_RECENT_AUTH_SECONDS', '600'),
    );
    const seconds = Number.isFinite(configuredSeconds)
      ? Math.max(60, configuredSeconds)
      : 600;
    if (Date.now() - actor.authenticatedAt.getTime() > seconds * 1000)
      throw new UnauthorizedException({
        code: 'AUTH_RECENT_LOGIN_REQUIRED',
        message: 'Recent authentication is required.',
      });
  }

  private requireRoot(actor: AuthenticatedUser) {
    if (!actor.isRoot)
      throw new ForbiddenException({
        code: 'ROOT_ACCESS_REQUIRED',
        message: 'Platform Root access is required.',
      });
  }

  private applicationView<T extends Record<string, unknown>>(
    application: T,
    actor: AuthenticatedUser,
    role?: string,
    audience: 'TENANT' | 'PLATFORM' = 'TENANT',
  ) {
    const status = application.status as ApplicationStatus;
    const deletedAt = (application.deletedAt as Date | null) ?? null;
    const suspendedAt = (application.suspendedAt as Date | null) ?? null;
    const suspensionSource =
      (application.suspensionSource as ApplicationSuspensionSource | null) ??
      null;
    const publishedVersion = Number(application.publishedVersion ?? 0);
    const canManage =
      actor.isRoot ||
      role === WorkspaceMemberRole.OWNER ||
      role === WorkspaceMemberRole.ADMIN;
    const canOwn = actor.isRoot || role === WorkspaceMemberRole.OWNER;
    const allowedActions: string[] = [];
    if (audience === 'PLATFORM') {
      if (!deletedAt && status !== ApplicationStatus.SUSPENDED)
        allowedActions.push('PLATFORM_SUSPEND');
      if (
        !deletedAt &&
        status === ApplicationStatus.SUSPENDED &&
        suspensionSource === ApplicationSuspensionSource.PLATFORM_OPERATOR
      )
        allowedActions.push('PLATFORM_REACTIVATE');
    } else if (deletedAt) {
      if (
        canOwn &&
        deletedAt.getTime() + APPLICATION_RESTORE_GRACE_MS > Date.now()
      )
        allowedActions.push('RESTORE');
    } else if (status !== ApplicationStatus.SUSPENDED) {
      if (canManage) allowedActions.push('UPDATE', 'MANAGE_DOMAINS');
      if (canOwn) allowedActions.push('CHANGE_LIFECYCLE', 'DELETE');
      if (
        canManage &&
        (
          [
            ApplicationStatus.DRAFT_ONLY,
            ApplicationStatus.ACTIVE,
            ApplicationStatus.MAINTENANCE,
          ] as ApplicationStatus[]
        ).includes(status)
      )
        allowedActions.push('PUBLISH');
    }
    const visibleApplication = { ...application } as Record<string, unknown>;
    if (!actor.isRoot) {
      delete visibleApplication.deletedBy;
      delete visibleApplication.suspendedBy;
      delete visibleApplication.suspensionReasonCode;
    }
    return {
      ...visibleApplication,
      lifecycle: {
        status,
        version: application.version,
        publishedVersion,
        deletedAt,
        ...(actor.isRoot ? { deletedBy: application.deletedBy ?? null } : {}),
        restorableUntil: deletedAt
          ? new Date(deletedAt.getTime() + APPLICATION_RESTORE_GRACE_MS)
          : null,
        suspendedAt,
        ...(actor.isRoot
          ? { suspendedBy: application.suspendedBy ?? null }
          : {}),
        suspensionSource,
        ...(actor.isRoot
          ? {
              suspensionReasonCode: application.suspensionReasonCode ?? null,
            }
          : {}),
        statusBeforeSuspension: application.statusBeforeSuspension ?? null,
        statusBeforeDeletion: application.statusBeforeDeletion ?? null,
      },
      allowedActions,
    };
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
