import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApplicationPanelSurfaceType,
  Prisma,
  WorkspaceMemberRole,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationPolicyService } from '@/modules/applications/policies/application-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import {
  CreateComponentDto,
  UpdateComponentDto,
  UpdateComponentLayoutDto,
} from '@/modules/builder/dto/component.dto';
import { ComponentBindingService } from '@/modules/builder/services/component-binding.service';
import {
  ComponentGridService,
  type NormalizedGrid,
} from '@/modules/builder/services/component-grid.service';
import { ComponentRegistryService } from '@/modules/builder/services/component-registry.service';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';

@Injectable()
export class ComponentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ApplicationPolicyService,
    private readonly mutation: ApplicationMutationService,
    private readonly registry: ComponentRegistryService,
    private readonly grids: ComponentGridService,
    private readonly bindings: ComponentBindingService,
  ) {}

  async registryList(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
  ) {
    await this.policy.require(actor, applicationId);
    return this.response(lang, 'builder.components.registry.retrieved', {
      components: this.registry.list(),
    });
  }

  async list(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    pageId: string,
  ) {
    await this.policy.require(actor, applicationId);
    await this.page(applicationId, pageId);
    const components = await this.prisma.builderComponent.findMany({
      where: { applicationId, pageId, deletedAt: null },
      orderBy: [{ order: 'asc' }, { id: 'asc' }],
    });
    return this.response(lang, 'builder.components.retrieved', { components });
  }

  async get(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    pageId: string,
    componentId: string,
  ) {
    await this.policy.require(actor, applicationId);
    const component = await this.component(applicationId, pageId, componentId);
    return this.response(lang, 'builder.component.retrieved', { component });
  }

  async create(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    pageId: string,
    dto: CreateComponentDto,
  ) {
    const { application } = await this.write(actor, applicationId);
    const page = await this.page(applicationId, pageId);
    const count = await this.prisma.builderComponent.count({
      where: { pageId, deletedAt: null },
    });
    if (count >= 100)
      throw new ConflictException({
        code: 'PAGE_COMPONENT_LIMIT_REACHED',
        message: 'A page can contain at most 100 active components.',
      });
    const definition = this.registry.resolve(dto.type, dto.componentVersion);
    this.surface(definition.dataSource, page.panel.surfaceType);
    this.surfacePolicy(page.panel.surfaceType, dto.accessPolicy);
    const grid = this.grids.normalize(dto.grid);
    this.minimum(grid, definition.minimumSize);
    await this.validateGrid(pageId, [{ id: 'new', grid }]);
    const { config, binding } = await this.bindings.validate({
      applicationId,
      type: dto.type,
      componentVersion: dto.componentVersion,
      config: dto.config,
      binding: dto.binding,
    });
    const key =
      dto.key ?? `${dto.type.toLowerCase()}_${randomBytes(4).toString('hex')}`;
    try {
      const component = await this.prisma.$transaction(async (tx) => {
        await this.lockPage(tx, pageId);
        const currentCount = await tx.builderComponent.count({
          where: { pageId, deletedAt: null },
        });
        if (currentCount >= 100)
          throw new ConflictException({
            code: 'PAGE_COMPONENT_LIMIT_REACHED',
            message: 'A page can contain at most 100 active components.',
          });
        const orderState = await tx.builderComponent.aggregate({
          where: { pageId, deletedAt: null },
          _max: { order: true },
        });
        const currentGrids = await tx.builderComponent.findMany({
          where: { pageId, deletedAt: null },
          select: { id: true, grid: true },
        });
        this.grids.validate([
          ...currentGrids.map((item) => ({
            id: item.id,
            grid: item.grid as unknown as NormalizedGrid,
          })),
          { id: 'new', grid },
        ]);
        const created = await tx.builderComponent.create({
          data: {
            applicationId,
            pageId,
            key,
            type: dto.type,
            componentVersion: dto.componentVersion,
            grid: grid as unknown as Prisma.InputJsonValue,
            config,
            binding,
            accessPolicy: dto.accessPolicy as Prisma.InputJsonValue | undefined,
            order: (orderState._max.order ?? -1) + 1,
            createdBy: actor.id,
            updatedBy: actor.id,
          },
        });
        await this.changed(tx, {
          actor,
          workspaceId: application.workspaceId,
          applicationId,
          pageId,
          componentId: created.id,
          action: 'CREATED',
          event: 'builder.component.created.v1',
          payload: { key, type: dto.type },
        });
        return created;
      });
      return this.response(lang, 'builder.component.created', { component });
    } catch (error) {
      this.unique(error);
    }
  }

  async update(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    pageId: string,
    componentId: string,
    dto: UpdateComponentDto,
  ) {
    const { application } = await this.write(actor, applicationId);
    const current = await this.component(applicationId, pageId, componentId);
    const page = await this.page(applicationId, pageId);
    const grid = dto.grid
      ? this.grids.normalize(dto.grid)
      : (current.grid as unknown as NormalizedGrid);
    const definition = this.registry.resolve(
      current.type,
      current.componentVersion,
    );
    this.surface(definition.dataSource, page.panel.surfaceType);
    this.surfacePolicy(page.panel.surfaceType, dto.accessPolicy);
    this.minimum(grid, definition.minimumSize);
    if (dto.grid)
      await this.validateGrid(pageId, [{ id: componentId, grid }], componentId);
    const { config, binding } = await this.bindings.validate({
      applicationId,
      type: current.type,
      componentVersion: current.componentVersion,
      config: dto.config ?? this.object(current.config),
      binding: dto.binding ?? this.object(current.binding),
    });
    const result = await this.prisma.$transaction(async (tx) => {
      await this.lockPage(tx, pageId);
      if (dto.grid) {
        const siblings = await tx.builderComponent.findMany({
          where: { pageId, id: { not: componentId }, deletedAt: null },
          select: { id: true, grid: true },
        });
        this.grids.validate([
          ...siblings.map((item) => ({
            id: item.id,
            grid: item.grid as unknown as NormalizedGrid,
          })),
          { id: componentId, grid },
        ]);
      }
      const updated = await tx.builderComponent.updateMany({
        where: {
          id: componentId,
          applicationId,
          pageId,
          version: dto.version,
          deletedAt: null,
        },
        data: {
          grid: grid as unknown as Prisma.InputJsonValue,
          config,
          binding,
          ...(dto.accessPolicy !== undefined
            ? {
                accessPolicy: dto.accessPolicy as Prisma.InputJsonValue,
              }
            : {}),
          updatedBy: actor.id,
          version: { increment: 1 },
        },
      });
      if (!updated.count) this.conflict();
      await this.changed(tx, {
        actor,
        workspaceId: application.workspaceId,
        applicationId,
        pageId,
        componentId,
        action: 'UPDATED',
        event: 'builder.component.updated.v1',
        payload: {
          gridChanged: Boolean(dto.grid),
          configChanged: Boolean(dto.config),
          bindingChanged: Boolean(dto.binding),
        },
      });
      return tx.builderComponent.findUniqueOrThrow({
        where: { id: componentId },
      });
    });
    return this.response(lang, 'builder.component.updated', {
      component: result,
    });
  }

  async remove(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    pageId: string,
    componentId: string,
    version: number,
  ) {
    const { application } = await this.write(actor, applicationId);
    await this.component(applicationId, pageId, componentId);
    await this.prisma.$transaction(async (tx) => {
      await this.lockPage(tx, pageId);
      const deleted = await tx.builderComponent.updateMany({
        where: {
          id: componentId,
          applicationId,
          pageId,
          version,
          deletedAt: null,
        },
        data: {
          deletedAt: new Date(),
          deletedBy: actor.id,
          updatedBy: actor.id,
          version: { increment: 1 },
        },
      });
      if (!deleted.count) this.conflict();
      await this.changed(tx, {
        actor,
        workspaceId: application.workspaceId,
        applicationId,
        pageId,
        componentId,
        action: 'DELETED',
        event: 'builder.component.deleted.v1',
        payload: {},
      });
    });
    return this.response(lang, 'builder.component.deleted', {
      id: componentId,
    });
  }

  async layout(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    pageId: string,
    dto: UpdateComponentLayoutDto,
  ) {
    const { application } = await this.write(actor, applicationId);
    await this.page(applicationId, pageId);
    const existing = await this.prisma.builderComponent.findMany({
      where: { applicationId, pageId, deletedAt: null },
      select: { id: true },
    });
    const expected = new Set(existing.map(({ id }) => id));
    if (
      dto.components.length !== expected.size ||
      dto.components.some(({ id }) => !expected.has(id))
    )
      throw new BadRequestException({
        code: 'COMPONENT_LAYOUT_SET_INVALID',
        message: 'Layout must contain every active component exactly once.',
      });
    const normalized = dto.components.map((item) => ({
      ...item,
      grid: this.grids.normalize(item.grid),
    }));
    this.grids.validate(normalized);
    await this.prisma.$transaction(async (tx) => {
      await this.lockPage(tx, pageId);
      const lockedExisting = await tx.builderComponent.findMany({
        where: { applicationId, pageId, deletedAt: null },
        select: { id: true },
      });
      const lockedSet = new Set(lockedExisting.map(({ id }) => id));
      if (
        normalized.length !== lockedSet.size ||
        normalized.some(({ id }) => !lockedSet.has(id))
      )
        throw new ConflictException({
          code: 'COMPONENT_LAYOUT_SET_CHANGED',
          message: 'Component set changed while the layout was being saved.',
        });
      for (const item of normalized) {
        const updated = await tx.builderComponent.updateMany({
          where: {
            id: item.id,
            applicationId,
            pageId,
            version: item.version,
            deletedAt: null,
          },
          data: {
            grid: item.grid as unknown as Prisma.InputJsonValue,
            order: item.order,
            updatedBy: actor.id,
            version: { increment: 1 },
          },
        });
        if (!updated.count) this.conflict();
      }
      await this.changed(tx, {
        actor,
        workspaceId: application.workspaceId,
        applicationId,
        pageId,
        componentId: pageId,
        action: 'LAYOUT_UPDATED',
        event: 'builder.component.layout-updated.v1',
        payload: { componentIds: normalized.map(({ id }) => id) },
      });
    });
    return this.list(lang, actor, applicationId, pageId);
  }

  private async validateGrid(
    pageId: string,
    additions: { id: string; grid: NormalizedGrid }[],
    excludedId?: string,
  ) {
    const existing = await this.prisma.builderComponent.findMany({
      where: {
        pageId,
        deletedAt: null,
        ...(excludedId ? { id: { not: excludedId } } : {}),
      },
      select: { id: true, grid: true },
    });
    this.grids.validate([
      ...existing.map(({ id, grid }) => ({
        id,
        grid: grid as unknown as NormalizedGrid,
      })),
      ...additions,
    ]);
  }

  private async lockPage(tx: Prisma.TransactionClient, pageId: string) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id"
      FROM "BuilderPage"
      WHERE "id" = ${pageId}::uuid AND "deletedAt" IS NULL
      FOR UPDATE
    `;
    if (!rows.length)
      throw new NotFoundException({
        code: 'PAGE_NOT_FOUND',
        message: 'Page was not found.',
      });
  }

  private minimum(
    grid: NormalizedGrid,
    minimum: { width: number; height: number },
  ) {
    for (const [breakpoint, placement] of Object.entries(grid)) {
      if (
        !placement.hidden &&
        (placement.width < minimum.width || placement.height < minimum.height)
      )
        throw new BadRequestException({
          code: 'COMPONENT_GRID_TOO_SMALL',
          message: `${breakpoint} grid requires at least ${minimum.width}x${minimum.height}.`,
        });
    }
  }

  private async changed(
    tx: Prisma.TransactionClient,
    input: {
      actor: AuthenticatedUser;
      workspaceId: string;
      applicationId: string;
      pageId: string;
      componentId: string;
      action: string;
      event: string;
      payload: Prisma.InputJsonObject;
    },
  ) {
    await this.mutation.touchDraft(tx, input.applicationId, input.actor.id);
    await this.mutation.audit(tx, {
      actorId: input.actor.id,
      workspaceId: input.workspaceId,
      action: `BUILDER_COMPONENT_${input.action}`,
      resource: 'BuilderComponent',
      resourceId: input.componentId,
      newValue: {
        applicationId: input.applicationId,
        pageId: input.pageId,
        ...input.payload,
      },
    });
    await this.mutation.event(
      tx,
      input.event,
      'BuilderComponent',
      input.componentId,
      {
        applicationId: input.applicationId,
        workspaceId: input.workspaceId,
        pageId: input.pageId,
        actorId: input.actor.id,
        ...input.payload,
      },
    );
  }

  private write(actor: AuthenticatedUser, applicationId: string) {
    return this.policy.require(actor, applicationId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
  }

  private async page(applicationId: string, pageId: string) {
    const page = await this.prisma.builderPage.findFirst({
      where: { id: pageId, applicationId, deletedAt: null },
      include: {
        panel: { select: { surfaceType: true } },
      },
    });
    if (!page)
      throw new NotFoundException({
        code: 'PAGE_NOT_FOUND',
        message: 'Page was not found.',
      });
    return page;
  }

  private surface(
    dataSource: 'MODEL' | 'NONE',
    surfaceType: ApplicationPanelSurfaceType,
  ) {
    if (
      surfaceType === ApplicationPanelSurfaceType.LANDING &&
      dataSource !== 'NONE'
    )
      throw new BadRequestException({
        code: 'LANDING_COMPONENT_TYPE_REQUIRED',
        message:
          'Landing pages accept presentation components without data-model bindings.',
      });
    if (
      surfaceType === ApplicationPanelSurfaceType.DASHBOARD &&
      dataSource === 'NONE'
    )
      throw new BadRequestException({
        code: 'DASHBOARD_COMPONENT_TYPE_REQUIRED',
        message:
          'Landing presentation components cannot be used on a dashboard page.',
      });
  }

  private surfacePolicy(
    surfaceType: ApplicationPanelSurfaceType,
    accessPolicy: Record<string, unknown> | undefined,
  ) {
    if (
      surfaceType === ApplicationPanelSurfaceType.LANDING &&
      accessPolicy !== undefined
    )
      throw new BadRequestException({
        code: 'LANDING_ACCESS_POLICY_NOT_ALLOWED',
        message:
          'Landing visibility is configured at site level; component access policies are not supported.',
      });
  }

  private async component(
    applicationId: string,
    pageId: string,
    componentId: string,
  ) {
    const component = await this.prisma.builderComponent.findFirst({
      where: { id: componentId, applicationId, pageId, deletedAt: null },
    });
    if (!component)
      throw new NotFoundException({
        code: 'COMPONENT_NOT_FOUND',
        message: 'Component was not found.',
      });
    return component;
  }

  private object(value: Prisma.JsonValue): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value
      : {};
  }

  private conflict(): never {
    throw new ConflictException({
      code: 'COMPONENT_VERSION_CONFLICT',
      message: 'Component was changed by another request.',
    });
  }

  private unique(error: unknown): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    )
      throw new ConflictException({
        code: 'COMPONENT_KEY_TAKEN',
        message: 'Component key is already used on this page.',
      });
    throw error;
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
