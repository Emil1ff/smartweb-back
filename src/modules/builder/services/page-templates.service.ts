import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApplicationPanelSurfaceType,
  BuilderComponentType,
  Prisma,
  WorkspaceMemberRole,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationPolicyService } from '@/modules/applications/policies/application-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import { ApplyPageTemplateDto } from '@/modules/builder/dto/page-template.dto';
import { ComponentBindingService } from '@/modules/builder/services/component-binding.service';
import {
  ComponentGridService,
  type NormalizedGrid,
} from '@/modules/builder/services/component-grid.service';
import { ComponentRegistryService } from '@/modules/builder/services/component-registry.service';
import { PageTemplateRegistryService } from '@/modules/builder/services/page-template-registry.service';

type MaterializedComponent = {
  key: string;
  type: BuilderComponentType;
  componentVersion: number;
  grid: NormalizedGrid;
  config: Prisma.InputJsonObject;
  binding: Prisma.InputJsonObject;
  order: number;
};

@Injectable()
export class PageTemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ApplicationPolicyService,
    private readonly mutation: ApplicationMutationService,
    private readonly templates: PageTemplateRegistryService,
    private readonly componentRegistry: ComponentRegistryService,
    private readonly componentGrid: ComponentGridService,
    private readonly componentBinding: ComponentBindingService,
  ) {}

  async list(lang: string, actor: AuthenticatedUser, applicationId: string) {
    await this.policy.require(actor, applicationId);
    return this.response(lang, 'builder.pageTemplates.retrieved', {
      templates: this.templates.list(),
    });
  }

  async apply(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: ApplyPageTemplateDto,
  ) {
    const { application } = await this.policy.require(actor, applicationId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
    const expectedDraftRevision = application.draft?.revision;
    if (!expectedDraftRevision)
      throw new NotFoundException({
        code: 'APPLICATION_DRAFT_NOT_FOUND',
        message: 'Application draft was not found.',
      });
    const template = this.templates.resolve(dto.templateKey);
    const panel = await this.prisma.applicationPanel.findFirst({
      where: {
        id: dto.panelId,
        applicationId,
        isActive: true,
        surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
      },
    });
    if (!panel)
      throw new NotFoundException({
        code: 'PANEL_NOT_FOUND',
        message: 'Panel was not found.',
      });
    const model = template.requiresModel
      ? await this.model(applicationId, dto.modelId)
      : null;
    const components = await this.materialize(
      applicationId,
      template.key,
      model,
    );
    this.componentGrid.validate(
      components.map(({ key, grid }) => ({ id: key, grid })),
    );
    const slug = dto.slug ?? this.slug(dto.name);
    const key = slug.replace(/-/g, '_');
    try {
      const page = await this.prisma.$transaction(async (tx) => {
        const lockedRevision = await this.lockDraft(tx, applicationId);
        if (lockedRevision !== expectedDraftRevision)
          throw new ConflictException({
            code: 'DRAFT_CHANGED_DURING_TEMPLATE_APPLY',
            message: 'Draft changed while the template was being prepared.',
          });
        const pageCount = await tx.builderPage.count({
          where: { applicationId, deletedAt: null },
        });
        if (pageCount >= 100)
          throw new BadRequestException({
            code: 'PAGE_LIMIT_REACHED',
            message: 'An application can contain at most 100 active pages.',
          });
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
            type: template.pageType,
            layout: { version: 1, grid: { columns: 12 } },
            presentation: {
              template: { key: template.key, version: template.version },
            },
            order,
            isHome: dto.isHome,
          },
        });
        for (const component of components)
          await tx.builderComponent.create({
            data: {
              applicationId,
              pageId: created.id,
              key: component.key,
              type: component.type,
              componentVersion: component.componentVersion,
              grid: component.grid as unknown as Prisma.InputJsonValue,
              config: component.config,
              binding: component.binding,
              order: component.order,
              createdBy: actor.id,
              updatedBy: actor.id,
            },
          });
        await this.mutation.touchDraft(tx, applicationId, actor.id);
        await this.mutation.audit(tx, {
          actorId: actor.id,
          workspaceId: application.workspaceId,
          action: 'BUILDER_PAGE_TEMPLATE_APPLIED',
          resource: 'BuilderPage',
          resourceId: created.id,
          newValue: {
            applicationId,
            panelId: dto.panelId,
            templateKey: template.key,
            templateVersion: template.version,
            modelId: model?.id ?? null,
            componentCount: components.length,
          },
        });
        await this.mutation.event(
          tx,
          'builder.page.template-applied.v1',
          'BuilderPage',
          created.id,
          {
            applicationId,
            workspaceId: application.workspaceId,
            actorId: actor.id,
            templateKey: template.key,
            templateVersion: template.version,
          },
        );
        return tx.builderPage.findUniqueOrThrow({
          where: { id: created.id },
          include: {
            components: { orderBy: [{ order: 'asc' }, { id: 'asc' }] },
          },
        });
      });
      return this.response(lang, 'builder.pageTemplate.applied', { page });
    } catch (error) {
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

  private async materialize(
    applicationId: string,
    templateKey: string,
    model: Awaited<ReturnType<PageTemplatesService['model']>> | null,
  ) {
    if (templateKey === 'blank') return [];
    if (!model)
      throw new BadRequestException({
        code: 'PAGE_TEMPLATE_MODEL_REQUIRED',
        message: 'This page template requires a data model.',
      });
    const columns = [
      ...model.fields.filter(({ isSystem }) => !isSystem),
      ...model.fields.filter(({ isSystem }) => isSystem),
    ]
      .slice(0, 8)
      .map(({ key }) => key);
    const editable = model.fields
      .filter(({ isSystem }) => !isSystem)
      .map(({ key }) => key);
    const definitions: Array<{
      key: string;
      type: BuilderComponentType;
      grid: NormalizedGrid;
      config: Record<string, unknown>;
      binding: Record<string, unknown>;
    }> = [];
    if (templateKey === 'data-table')
      definitions.push(
        this.table(model.id, model.pluralName, columns, this.grid(0, 0, 12, 6)),
      );
    if (templateKey === 'crud-management') {
      if (!editable.length)
        throw new BadRequestException({
          code: 'PAGE_TEMPLATE_MODEL_INCOMPATIBLE',
          message: 'CRUD template requires at least one editable model field.',
        });
      definitions.push(
        this.table(model.id, model.pluralName, columns, {
          desktop: { x: 0, y: 0, width: 8, height: 6, hidden: false },
          tablet: { x: 0, y: 0, width: 12, height: 5, hidden: false },
          mobile: { x: 0, y: 0, width: 12, height: 5, hidden: false },
        }),
        {
          key: 'create_form',
          type: BuilderComponentType.FORM,
          grid: {
            desktop: { x: 8, y: 0, width: 4, height: 6, hidden: false },
            tablet: { x: 0, y: 5, width: 12, height: 5, hidden: false },
            mobile: { x: 0, y: 5, width: 12, height: 5, hidden: false },
          },
          config: { title: `Create ${model.name}`, submitLabel: 'Create' },
          binding: { modelId: model.id, fields: editable, mode: 'CREATE' },
        },
      );
    }
    if (templateKey === 'analytics-overview')
      definitions.push(
        {
          key: 'record_count',
          type: BuilderComponentType.STATISTIC,
          grid: this.grid(0, 0, 3, 2),
          config: { label: `Total ${model.pluralName}`, emptyValue: '0' },
          binding: { modelId: model.id, aggregation: 'COUNT', filters: [] },
        },
        this.table(model.id, model.pluralName, columns, this.grid(0, 2, 12, 6)),
      );
    return Promise.all(
      definitions.map(async (definition, order) => {
        const componentVersion = 1;
        const registry = this.componentRegistry.resolve(
          definition.type,
          componentVersion,
        );
        const grid = this.componentGrid.normalize(definition.grid);
        this.minimum(grid, registry.minimumSize);
        const validated = await this.componentBinding.validate({
          applicationId,
          type: definition.type,
          componentVersion,
          config: definition.config,
          binding: definition.binding,
        });
        return {
          key: definition.key,
          type: definition.type,
          componentVersion,
          grid,
          config: validated.config,
          binding: validated.binding,
          order,
        } satisfies MaterializedComponent;
      }),
    );
  }

  private table(
    modelId: string,
    title: string,
    columns: string[],
    grid: NormalizedGrid,
  ) {
    return {
      key: 'records_table',
      type: BuilderComponentType.TABLE,
      grid,
      config: {
        title,
        pageSize: 25,
        showSearch: true,
        selectable: false,
        emptyMessage: 'No records yet.',
        rowActions: [],
      },
      binding: { modelId, columns, filters: [] },
    };
  }

  private grid(x: number, y: number, width: number, height: number) {
    return {
      desktop: { x, y, width, height, hidden: false },
      tablet: { x: 0, y, width: 12, height, hidden: false },
      mobile: { x: 0, y, width: 12, height, hidden: false },
    };
  }

  private async model(applicationId: string, modelId?: string) {
    if (!modelId)
      throw new BadRequestException({
        code: 'PAGE_TEMPLATE_MODEL_REQUIRED',
        message: 'This page template requires a data model.',
      });
    const model = await this.prisma.dataModel.findFirst({
      where: { id: modelId, applicationId, deletedAt: null },
      include: {
        fields: {
          where: { isDeprecated: false },
          orderBy: [{ order: 'asc' }, { id: 'asc' }],
        },
      },
    });
    if (!model)
      throw new NotFoundException({
        code: 'PAGE_TEMPLATE_MODEL_NOT_FOUND',
        message: 'The selected model does not belong to this application.',
      });
    return model;
  }

  private async lockDraft(tx: Prisma.TransactionClient, applicationId: string) {
    const rows = await tx.$queryRaw<Array<{ id: string; revision: number }>>`
      SELECT "id", "revision" FROM "ApplicationDraft"
      WHERE "applicationId" = ${applicationId}::uuid
      FOR UPDATE
    `;
    if (!rows.length)
      throw new NotFoundException({
        code: 'APPLICATION_DRAFT_NOT_FOUND',
        message: 'Application draft was not found.',
      });
    return rows[0].revision;
  }

  private minimum(
    grid: NormalizedGrid,
    minimum: { width: number; height: number },
  ) {
    const invalid = Object.values(grid).some(
      (item) =>
        !item.hidden &&
        (item.width < minimum.width || item.height < minimum.height),
    );
    if (invalid)
      throw new BadRequestException({
        code: 'PAGE_TEMPLATE_COMPONENT_TOO_SMALL',
        message: 'Template component does not satisfy registry minimum size.',
      });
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
