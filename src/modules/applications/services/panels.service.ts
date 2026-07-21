import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import {
  ApplicationPanelMode,
  BuilderPageStatus,
  BuilderPageType,
  Prisma,
  WorkspaceMemberRole,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  CreatePanelDto,
  UpdatePanelDto,
} from '@/modules/applications/dto/panel.dto';
import { ApplicationPolicyService } from '@/modules/applications/policies/application-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { APPLICATION_SYSTEM_PAGE_BINDINGS } from '@/modules/application-system/constants/application-system.constants';

@Injectable()
export class PanelsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ApplicationPolicyService,
    private readonly mutation: ApplicationMutationService,
  ) {}

  async list(lang: string, actor: AuthenticatedUser, applicationId: string) {
    await this.policy.require(actor, applicationId);
    const panels = await this.prisma.applicationPanel.findMany({
      where: { applicationId },
      orderBy: [{ order: 'asc' }, { id: 'asc' }],
      include: {
        _count: { select: { pages: { where: { deletedAt: null } } } },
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
    try {
      const panel = await this.prisma.$transaction(async (tx) => {
        if (dto.isDefault)
          await tx.applicationPanel.updateMany({
            where: { applicationId, isDefault: true },
            data: { isDefault: false },
          });
        const order = await tx.applicationPanel.count({
          where: { applicationId },
        });
        const created = await tx.applicationPanel.create({
          data: {
            applicationId,
            key: dto.key,
            name: dto.name.trim(),
            slug: dto.slug ?? dto.key.replace(/_/g, '-'),
            layoutType: dto.layoutType,
            isDefault: dto.isDefault,
            themeOverride: dto.themeOverride as
              Prisma.InputJsonValue | undefined,
            accessPolicy: dto.accessPolicy as Prisma.InputJsonValue | undefined,
            order,
          },
        });
        const templates = [
          ['home', 'Dashboard', 'home', BuilderPageType.DASHBOARD, true, null],
          [
            'profile',
            'Profile',
            'profile',
            BuilderPageType.SYSTEM,
            false,
            APPLICATION_SYSTEM_PAGE_BINDINGS.profile,
          ],
          [
            'notifications',
            'Notifications',
            'notifications',
            BuilderPageType.SYSTEM,
            false,
            APPLICATION_SYSTEM_PAGE_BINDINGS.notifications,
          ],
          [
            'audit',
            'Audit logs',
            'audit',
            BuilderPageType.SYSTEM,
            false,
            APPLICATION_SYSTEM_PAGE_BINDINGS.audit,
          ],
          [
            'settings',
            'Settings',
            'settings',
            BuilderPageType.SYSTEM,
            false,
            APPLICATION_SYSTEM_PAGE_BINDINGS.settings,
          ],
        ] as const;
        await tx.builderPage.createMany({
          data: templates.map(
            ([key, name, slug, type, isHome, binding], index) => ({
              applicationId,
              panelId: created.id,
              key: `${dto.key}_${key}`,
              name,
              slug,
              type,
              status: BuilderPageStatus.DRAFT,
              layout: { version: 1, grid: { columns: 12 } },
              presentation: binding
                ? { version: 1, systemBinding: binding }
                : undefined,
              order: index,
              isHome,
              isSystem: type === BuilderPageType.SYSTEM,
            }),
          ),
        });
        await tx.application.update({
          where: { id: applicationId },
          data: { panelMode: ApplicationPanelMode.MULTIPLE },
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
        return created;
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
      where: { id: panelId, applicationId },
    });
    if (!current)
      throw new BadRequestException({
        code: 'PANEL_NOT_FOUND',
        message: 'Panel was not found.',
      });
    if (dto.isActive === false) {
      const activeCount = await this.prisma.applicationPanel.count({
        where: { applicationId, isActive: true },
      });
      if (activeCount <= 1 || current.isDefault)
        throw new BadRequestException({
          code: 'LAST_OR_DEFAULT_PANEL',
          message: 'The last active or default panel cannot be disabled.',
        });
    }
    const { version, ...changes } = dto;
    const panel = await this.prisma.$transaction(async (tx) => {
      if (changes.isDefault)
        await tx.applicationPanel.updateMany({
          where: { applicationId, isDefault: true, id: { not: panelId } },
          data: { isDefault: false },
        });
      const result = await tx.applicationPanel.updateMany({
        where: { id: panelId, applicationId, version },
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
      return tx.applicationPanel.findUniqueOrThrow({ where: { id: panelId } });
    });
    return this.response(lang, 'builder.panel.updated', { panel });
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
