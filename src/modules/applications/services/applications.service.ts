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
  ApplicationStatus,
  BuilderPageStatus,
  BuilderPageType,
  DomainMappingStatus,
  DomainMappingType,
  Prisma,
  WorkspaceMemberRole,
} from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { WorkspacePolicyService } from '@/modules/workspaces/services/workspace-policy.service';
import {
  CreateApplicationDto,
  UpdateApplicationDto,
} from '@/modules/applications/dto/application.dto';
import { ApplicationPolicyService } from '@/modules/applications/policies/application-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import {
  buildLocalizedResponse,
  resolveLanguage,
  type TranslationKey,
} from '@/common/i18n/translations';
import {
  APPLICATION_SYSTEM_PERMISSIONS,
  applicationSystemPages,
} from '@/modules/application-system/constants/application-system.constants';
import { ApplicationCatalogService } from '@/modules/applications/services/application-catalog.service';
import { ApplicationTemplateMaterializerService } from '@/modules/applications/services/application-template-materializer.service';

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
  ) {}

  async list(lang: string, actor: AuthenticatedUser, workspaceId: string) {
    await this.workspacePolicy.require(lang, actor, workspaceId);
    const applications = await this.prisma.application.findMany({
      where: { workspaceId, deletedAt: null },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      include: {
        panels: { orderBy: [{ order: 'asc' }, { id: 'asc' }] },
        draft: true,
        _count: { select: { pages: true, models: true, relations: true } },
      },
    });
    return this.response(lang, 'applications.list.retrieved', { applications });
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

  async domains(lang: string, actor: AuthenticatedUser, applicationId: string) {
    await this.policy.require(actor, applicationId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
    const domains = await this.prisma.domainMapping.findMany({
      where: { applicationId, deletedAt: null },
      select: {
        id: true,
        hostname: true,
        type: true,
        status: true,
        isPrimary: true,
        redirectToPrimary: true,
        verifiedAt: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    });
    return this.response(lang, 'applications.domains.retrieved', { domains });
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
    const slug = dto.slug ?? this.slug(dto.name);
    if (
      dto.panelMode === ApplicationPanelMode.MULTIPLE &&
      dto.accessMode !== ApplicationAccessMode.RBAC
    )
      throw new BadRequestException({
        code: 'MULTI_PANEL_REQUIRES_RBAC',
        message: 'Multi-panel applications require RBAC access mode.',
      });
    try {
      const applicationId = await this.prisma.$transaction(async (tx) => {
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
            visibility: dto.visibility,
            accessMode: dto.accessMode,
            panelMode: dto.panelMode,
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
                isPrimary: true,
                verifiedAt: new Date(),
              },
            },
          },
        });
        if (dto.accessMode === ApplicationAccessMode.RBAC)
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
            isDefault: true,
            isSystem: true,
          },
        });
        if (dto.accessMode === ApplicationAccessMode.RBAC) {
          const audienceRole =
            dto.panelMode === ApplicationPanelMode.MULTIPLE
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
      )
        throw new ConflictException({
          code: 'APPLICATION_SLUG_TAKEN',
          message: 'Application slug is already used in this workspace.',
        });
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
      await tx.application.update({
        where: { id: applicationId },
        data: { deletedAt: new Date(), status: ApplicationStatus.ARCHIVED },
      });
      await tx.domainMapping.updateMany({
        where: { applicationId, deletedAt: null },
        data: { status: DomainMappingStatus.SUSPENDED },
      });
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        action: 'APPLICATION_DELETED',
        resource: 'Application',
        resourceId: applicationId,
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
    return `${base}-${Math.random().toString(36).slice(2, 8)}`;
  }
}
