import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, WorkspaceMemberRole } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationPolicyService } from '@/modules/applications/policies/application-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import {
  CreatePageDto,
  ReorderPagesDto,
  UpdatePageDto,
} from '@/modules/builder/dto/page.dto';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';

@Injectable()
export class PagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ApplicationPolicyService,
    private readonly mutation: ApplicationMutationService,
  ) {}

  async list(lang: string, actor: AuthenticatedUser, applicationId: string) {
    await this.policy.require(actor, applicationId);
    const pages = await this.prisma.builderPage.findMany({
      where: { applicationId, deletedAt: null },
      orderBy: [{ panelId: 'asc' }, { order: 'asc' }, { id: 'asc' }],
    });
    return this.response(lang, 'builder.pages.retrieved', { pages });
  }

  async get(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    pageId: string,
  ) {
    await this.policy.require(actor, applicationId);
    const page = await this.prisma.builderPage.findFirst({
      where: { id: pageId, applicationId, deletedAt: null },
      include: {
        components: {
          where: { deletedAt: null },
          orderBy: [{ order: 'asc' }, { id: 'asc' }],
        },
      },
    });
    if (!page)
      throw new NotFoundException({
        code: 'PAGE_NOT_FOUND',
        message: 'Page was not found.',
      });
    return this.response(lang, 'builder.page.retrieved', { page });
  }

  async create(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: CreatePageDto,
  ) {
    const { application } = await this.policy.require(actor, applicationId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
    const panel = await this.prisma.applicationPanel.findFirst({
      where: { id: dto.panelId, applicationId, isActive: true },
    });
    if (!panel)
      throw new NotFoundException({
        code: 'PANEL_NOT_FOUND',
        message: 'Panel was not found.',
      });
    const slug = dto.slug ?? this.slug(dto.name);
    const key = dto.key ?? slug.replace(/-/g, '_');
    try {
      const page = await this.prisma.$transaction(async (tx) => {
        if (dto.isHome)
          await tx.builderPage.updateMany({
            where: { panelId: dto.panelId, isHome: true, deletedAt: null },
            data: { isHome: false },
          });
        const order = await tx.builderPage.count({
          where: { panelId: dto.panelId, deletedAt: null },
        });
        const created = await tx.builderPage.create({
          data: {
            applicationId,
            panelId: dto.panelId,
            key,
            name: dto.name.trim(),
            slug,
            icon: dto.icon,
            type: dto.type,
            layout: this.layout(dto.layout),
            dataBindings: dto.dataBindings as Prisma.InputJsonValue | undefined,
            order,
            isHome: dto.isHome,
          },
        });
        await this.mutation.touchDraft(tx, applicationId, actor.id);
        await this.mutation.audit(tx, {
          actorId: actor.id,
          workspaceId: application.workspaceId,
          action: 'BUILDER_PAGE_CREATED',
          resource: 'BuilderPage',
          resourceId: created.id,
          newValue: { applicationId, panelId: dto.panelId, key, slug },
        });
        await this.mutation.event(
          tx,
          'builder.page.created.v1',
          'BuilderPage',
          created.id,
          {
            applicationId,
            workspaceId: application.workspaceId,
            actorId: actor.id,
          },
        );
        return created;
      });
      return this.response(lang, 'builder.page.created', { page });
    } catch (error) {
      this.unique(error);
    }
  }

  async update(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    pageId: string,
    dto: UpdatePageDto,
  ) {
    const { application } = await this.policy.require(actor, applicationId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
    const current = await this.find(applicationId, pageId);
    if (current.isSystem && dto.slug && dto.slug !== current.slug)
      throw new BadRequestException({
        code: 'SYSTEM_PAGE_SLUG_IMMUTABLE',
        message: 'System page slug cannot be changed.',
      });
    const { version, ...changes } = dto;
    try {
      const page = await this.prisma.$transaction(async (tx) => {
        if (changes.isHome)
          await tx.builderPage.updateMany({
            where: {
              panelId: current.panelId,
              isHome: true,
              id: { not: pageId },
              deletedAt: null,
            },
            data: { isHome: false },
          });
        const result = await tx.builderPage.updateMany({
          where: { id: pageId, applicationId, version, deletedAt: null },
          data: {
            ...changes,
            layout: changes.layout ? this.layout(changes.layout) : undefined,
            dataBindings: changes.dataBindings as
              Prisma.InputJsonValue | undefined,
            accessPolicy: changes.accessPolicy as
              Prisma.InputJsonValue | undefined,
            presentation: changes.presentation as
              Prisma.InputJsonValue | undefined,
            version: { increment: 1 },
          },
        });
        if (!result.count)
          throw new ConflictException({
            code: 'PAGE_VERSION_CONFLICT',
            message: 'Page was changed by another request.',
          });
        await this.mutation.touchDraft(tx, applicationId, actor.id);
        await this.mutation.audit(tx, {
          actorId: actor.id,
          workspaceId: application.workspaceId,
          action: 'BUILDER_PAGE_UPDATED',
          resource: 'BuilderPage',
          resourceId: pageId,
          newValue: changes as Prisma.InputJsonValue,
        });
        await this.mutation.event(
          tx,
          'builder.page.updated.v1',
          'BuilderPage',
          pageId,
          {
            applicationId,
            workspaceId: application.workspaceId,
            actorId: actor.id,
          },
        );
        return tx.builderPage.findUniqueOrThrow({ where: { id: pageId } });
      });
      return this.response(lang, 'builder.page.updated', { page });
    } catch (error) {
      this.unique(error);
    }
  }

  async remove(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    pageId: string,
  ) {
    const { application } = await this.policy.require(actor, applicationId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
    const page = await this.find(applicationId, pageId);
    if (page.isSystem || page.isHome)
      throw new BadRequestException({
        code: 'PROTECTED_PAGE',
        message: 'System and home pages cannot be deleted.',
      });
    await this.prisma.$transaction(async (tx) => {
      await tx.builderPage.update({
        where: { id: pageId },
        data: { deletedAt: new Date() },
      });
      await tx.builderComponent.updateMany({
        where: { pageId, applicationId, deletedAt: null },
        data: {
          deletedAt: new Date(),
          deletedBy: actor.id,
          updatedBy: actor.id,
          version: { increment: 1 },
        },
      });
      await this.mutation.touchDraft(tx, applicationId, actor.id);
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        action: 'BUILDER_PAGE_DELETED',
        resource: 'BuilderPage',
        resourceId: pageId,
      });
      await this.mutation.event(
        tx,
        'builder.page.deleted.v1',
        'BuilderPage',
        pageId,
        {
          applicationId,
          workspaceId: application.workspaceId,
          actorId: actor.id,
        },
      );
    });
    return this.response(lang, 'builder.page.deleted', { id: pageId });
  }

  async reorder(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    panelId: string,
    dto: ReorderPagesDto,
  ) {
    const { application } = await this.policy.require(actor, applicationId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
    const existing = await this.prisma.builderPage.findMany({
      where: { applicationId, panelId, deletedAt: null },
      select: { id: true },
    });
    const expected = new Set(existing.map(({ id }) => id));
    if (
      dto.pages.length !== expected.size ||
      dto.pages.some(({ id }) => !expected.has(id))
    )
      throw new BadRequestException({
        code: 'PAGE_REORDER_SET_INVALID',
        message: 'Reorder request must contain every active page exactly once.',
      });
    await this.prisma.$transaction(async (tx) => {
      await Promise.all(
        dto.pages.map(({ id, order }) =>
          tx.builderPage.update({ where: { id }, data: { order } }),
        ),
      );
      await this.mutation.touchDraft(tx, applicationId, actor.id);
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        action: 'BUILDER_PAGES_REORDERED',
        resource: 'ApplicationPanel',
        resourceId: panelId,
      });
    });
    return this.list(lang, actor, applicationId);
  }

  private async find(applicationId: string, pageId: string) {
    const page = await this.prisma.builderPage.findFirst({
      where: { id: pageId, applicationId, deletedAt: null },
    });
    if (!page)
      throw new NotFoundException({
        code: 'PAGE_NOT_FOUND',
        message: 'Page was not found.',
      });
    return page;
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

  private layout(value?: Record<string, unknown>): Prisma.InputJsonValue {
    const layout = value ?? { version: 1, grid: { columns: 12 } };
    if ('components' in layout)
      throw new BadRequestException({
        code: 'PAGE_LAYOUT_COMPONENTS_FORBIDDEN',
        message: 'Components must be managed through component endpoints.',
      });
    const allowed = new Set(['version', 'grid']);
    const unknown = Object.keys(layout).filter((key) => !allowed.has(key));
    if (unknown.length)
      throw new BadRequestException({
        code: 'PAGE_LAYOUT_INVALID',
        message: `Unsupported page layout keys: ${unknown.join(', ')}.`,
      });
    const grid = layout.grid;
    if (!grid || typeof grid !== 'object' || Array.isArray(grid))
      throw new BadRequestException({
        code: 'PAGE_LAYOUT_INVALID',
        message: 'Page layout grid is required.',
      });
    const columns = (grid as Record<string, unknown>).columns;
    if (columns !== 12)
      throw new BadRequestException({
        code: 'PAGE_LAYOUT_INVALID',
        message: 'Page layout must use exactly 12 columns.',
      });
    return layout as Prisma.InputJsonValue;
  }

  private slug(value: string) {
    const slug = value
      .trim()
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    if (!slug)
      throw new BadRequestException({
        code: 'PAGE_SLUG_INVALID',
        message: 'Page slug is invalid.',
      });
    return slug.slice(0, 80);
  }

  private unique(error: unknown): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    )
      throw new ConflictException({
        code: 'PAGE_KEY_OR_SLUG_TAKEN',
        message: 'Page key or slug is already used.',
      });
    throw error;
  }
}
