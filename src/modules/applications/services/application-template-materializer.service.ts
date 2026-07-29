import { BadRequestException, Injectable } from '@nestjs/common';
import {
  ApplicationAccessMode,
  BuilderComponentType,
  BuilderPageStatus,
  DataFieldType,
  Prisma,
} from '@prisma/client';
import type { ApplicationTemplateDefinition } from '@/modules/applications/services/application-catalog-validator.service';
import { isReservedLandingPageKey } from '@/modules/builder/constants/reserved-identifiers.constants';

const SYSTEM_FIELDS = [
  {
    key: 'id',
    label: 'ID',
    type: DataFieldType.TEXT,
    required: true,
    unique: true,
    indexed: true,
    sortable: true,
  },
  {
    key: 'created_at',
    label: 'Created at',
    type: DataFieldType.DATETIME,
    required: true,
    indexed: true,
    sortable: true,
  },
  {
    key: 'updated_at',
    label: 'Updated at',
    type: DataFieldType.DATETIME,
    required: true,
    sortable: true,
  },
  {
    key: 'created_by',
    label: 'Created by',
    type: DataFieldType.TEXT,
    required: true,
    indexed: true,
  },
  {
    key: 'owner_id',
    label: 'Owner',
    type: DataFieldType.TEXT,
    required: false,
    indexed: true,
  },
  {
    key: 'version',
    label: 'Version',
    type: DataFieldType.INTEGER,
    required: true,
    sortable: true,
  },
] as const;

type TemplateComponent = {
  key: string;
  type: BuilderComponentType;
  componentVersion: number;
  grid: Prisma.InputJsonObject;
  config: Prisma.InputJsonObject;
  binding: Prisma.InputJsonObject;
};

@Injectable()
export class ApplicationTemplateMaterializerService {
  async materialize(
    tx: Prisma.TransactionClient,
    input: {
      applicationId: string;
      panelId: string;
      actorId: string;
      accessMode: ApplicationAccessMode;
      definition: ApplicationTemplateDefinition;
      pageOrderOffset: number;
    },
  ) {
    const reservedPage = input.definition.pages.find(({ key }) =>
      isReservedLandingPageKey(key),
    );
    if (reservedPage)
      throw new BadRequestException({
        code: 'APPLICATION_CATALOG_INVALID',
        message: `Template page key ${reservedPage.key} is reserved.`,
      });

    const models = new Map<
      string,
      { id: string; name: string; pluralName: string; fields: string[] }
    >();
    for (const modelDefinition of input.definition.models) {
      const model = await tx.dataModel.create({
        data: {
          applicationId: input.applicationId,
          key: modelDefinition.key,
          name: modelDefinition.name,
          pluralName: modelDefinition.pluralName,
          ownershipMode: modelDefinition.ownershipMode,
        },
      });
      await tx.dataField.createMany({
        data: [
          ...SYSTEM_FIELDS.map((field, order) => ({
            modelId: model.id,
            ...field,
            isSystem: true,
            searchable: field.key === 'id',
            order,
            presentation: { hiddenInForms: true },
          })),
          ...modelDefinition.fields.map((field, index) => ({
            modelId: model.id,
            ...field,
            indexed: field.indexed || field.unique,
            order: SYSTEM_FIELDS.length + index,
          })),
        ],
      });
      if (input.accessMode === ApplicationAccessMode.RBAC)
        await tx.applicationPermission.createMany({
          data: ['View', 'Create', 'Update', 'Delete', 'Export'].map(
            (action) => ({
              applicationId: input.applicationId,
              code: `${model.key}.${action}`,
              name: `${model.pluralName} ${action}`,
              description: `${action} access for the ${model.pluralName} model.`,
              isSystem: true,
            }),
          ),
          skipDuplicates: true,
        });
      models.set(model.key, {
        id: model.id,
        name: model.name,
        pluralName: model.pluralName,
        fields: modelDefinition.fields.map(({ key }) => key),
      });
    }

    let componentCount = 0;
    for (const [index, pageDefinition] of input.definition.pages.entries()) {
      const model = pageDefinition.modelKey
        ? models.get(pageDefinition.modelKey)
        : undefined;
      const page = await tx.builderPage.create({
        data: {
          applicationId: input.applicationId,
          panelId: input.panelId,
          key: pageDefinition.key,
          name: pageDefinition.name,
          slug: pageDefinition.slug,
          type: pageDefinition.type,
          status: BuilderPageStatus.DRAFT,
          layout: { version: 1, grid: { columns: 12 } },
          presentation: {
            version: 1,
            applicationTemplate: pageDefinition.template,
          },
          order: input.pageOrderOffset + index,
        },
      });
      const components = model
        ? this.components(pageDefinition.template, model)
        : [];
      if (components.length)
        await tx.builderComponent.createMany({
          data: components.map((component, order) => ({
            applicationId: input.applicationId,
            pageId: page.id,
            ...component,
            order,
            createdBy: input.actorId,
            updatedBy: input.actorId,
          })),
        });
      componentCount += components.length;
    }
    return {
      modelCount: models.size,
      pageCount: input.definition.pages.length,
      componentCount,
    };
  }

  private components(
    template: string,
    model: { id: string; name: string; pluralName: string; fields: string[] },
  ): TemplateComponent[] {
    const columns = [...model.fields, 'created_at', 'updated_at'].slice(0, 8);
    const table = (grid: Prisma.InputJsonObject): TemplateComponent => ({
      key: 'records_table',
      type: BuilderComponentType.TABLE,
      componentVersion: 1,
      grid,
      config: {
        title: model.pluralName,
        pageSize: 25,
        showSearch: true,
        selectable: false,
        emptyMessage: 'No records yet.',
        rowActions: [],
      },
      binding: { modelId: model.id, columns, filters: [] },
    });
    if (template === 'data-table') return [table(this.grid(0, 0, 12, 6))];
    if (template === 'crud-management')
      return [
        table(this.responsiveGrid(0, 0, 8, 6)),
        {
          key: 'create_form',
          type: BuilderComponentType.FORM,
          componentVersion: 1,
          grid: this.responsiveGrid(8, 0, 4, 6, 6),
          config: { title: `Create ${model.name}`, submitLabel: 'Create' },
          binding: { modelId: model.id, fields: model.fields, mode: 'CREATE' },
        },
      ];
    if (template === 'analytics-overview')
      return [
        {
          key: 'record_count',
          type: BuilderComponentType.STATISTIC,
          componentVersion: 1,
          grid: this.grid(0, 0, 3, 2),
          config: { label: `Total ${model.pluralName}`, emptyValue: '0' },
          binding: { modelId: model.id, aggregation: 'COUNT', filters: [] },
        },
        table(this.grid(0, 2, 12, 6)),
      ];
    return [];
  }

  private grid(
    x: number,
    y: number,
    width: number,
    height: number,
  ): Prisma.InputJsonObject {
    return {
      desktop: { x, y, width, height, hidden: false },
      tablet: { x: 0, y, width: 12, height, hidden: false },
      mobile: { x: 0, y, width: 12, height, hidden: false },
    };
  }

  private responsiveGrid(
    x: number,
    y: number,
    width: number,
    height: number,
    stackedY = y,
  ): Prisma.InputJsonObject {
    return {
      desktop: { x, y, width, height, hidden: false },
      tablet: { x: 0, y: stackedY, width: 12, height, hidden: false },
      mobile: { x: 0, y: stackedY, width: 12, height, hidden: false },
    };
  }
}
