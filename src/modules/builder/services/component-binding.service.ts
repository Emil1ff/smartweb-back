import { BadRequestException, Injectable } from '@nestjs/common';
import {
  ApplicationPanelSurfaceType,
  BuilderComponentType,
  DataFieldType,
  FileAssetAccess,
  FileAssetStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import { ComponentRegistryService } from '@/modules/builder/services/component-registry.service';

type DataModelWithFields = Prisma.DataModelGetPayload<{
  include: { fields: true };
}>;

const FILTER_OPERATORS = new Set([
  'EQ',
  'NE',
  'CONTAINS',
  'STARTS_WITH',
  'ENDS_WITH',
  'GT',
  'GTE',
  'LT',
  'LTE',
  'IN',
  'IS_NULL',
]);

const NUMERIC_TYPES = new Set<DataFieldType>([
  DataFieldType.INTEGER,
  DataFieldType.DECIMAL,
  DataFieldType.CURRENCY,
  DataFieldType.PERCENT,
]);

@Injectable()
export class ComponentBindingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ComponentRegistryService,
  ) {}

  async validate(input: {
    applicationId: string;
    type: BuilderComponentType;
    componentVersion: number;
    config: Record<string, unknown>;
    binding: Record<string, unknown>;
  }) {
    const definition = this.registry.resolve(
      input.type,
      input.componentVersion,
    );
    const config = await this.config(
      input.applicationId,
      definition.actions,
      input.type,
      input.config,
      definition.dataSource,
    );
    if (definition.dataSource === 'NONE') {
      this.keys(input.binding, [], 'binding');
      return {
        config,
        binding: {} as Prisma.InputJsonObject,
        model: null,
      };
    }
    const modelId = this.string(input.binding.modelId, 'binding.modelId');
    const model = await this.prisma.dataModel.findFirst({
      where: {
        id: modelId,
        applicationId: input.applicationId,
        deletedAt: null,
      },
      include: {
        fields: {
          where: { isDeprecated: false },
          orderBy: [{ order: 'asc' }, { id: 'asc' }],
        },
      },
    });
    if (!model)
      this.invalid(
        'COMPONENT_MODEL_NOT_FOUND',
        'The bound model does not belong to this application.',
      );
    const binding = this.binding(input.type, input.binding, model);
    return { config, binding, model };
  }

  private async config(
    applicationId: string,
    allowedActions: string[],
    type: BuilderComponentType,
    value: Record<string, unknown>,
    dataSource: 'MODEL' | 'NONE',
  ) {
    const allowed: Record<BuilderComponentType, string[]> = {
      TABLE: [
        'title',
        'pageSize',
        'showSearch',
        'selectable',
        'emptyMessage',
        'rowActions',
      ],
      FORM: ['title', 'submitLabel', 'successAction'],
      DETAIL: ['title', 'emptyMessage', 'actions'],
      STATISTIC: ['label', 'format', 'emptyValue', 'action'],
      HERO: [
        'eyebrow',
        'title',
        'description',
        'imageUrl',
        'imageAssetId',
        'imageAlt',
        'alignment',
        'primaryAction',
        'secondaryAction',
      ],
      TEXT: ['eyebrow', 'title', 'body', 'alignment'],
      IMAGE: ['src', 'assetId', 'alt', 'caption', 'fit', 'action'],
      CTA: [
        'eyebrow',
        'title',
        'description',
        'alignment',
        'primaryAction',
        'secondaryAction',
      ],
      FEATURES: ['eyebrow', 'title', 'description', 'items', 'columns'],
      FAQ: ['eyebrow', 'title', 'description', 'items'],
      TESTIMONIALS: ['eyebrow', 'title', 'description', 'items', 'columns'],
      CONTACT_FORM: [
        'eyebrow',
        'title',
        'description',
        'fields',
        'submitLabel',
        'successMessage',
        'privacyText',
      ],
      NAVBAR: [
        'brandName',
        'logoUrl',
        'logoAssetId',
        'logoAlt',
        'items',
        'action',
      ],
      FOOTER: ['brandName', 'description', 'links', 'copyright'],
    };
    const landingSectionFields =
      dataSource === 'NONE' ? ['sectionName', 'sectionKey', 'variant'] : [];
    this.keys(value, [...allowed[type], ...landingSectionFields], 'config');
    const result = { ...value };
    if (value.sectionName !== undefined)
      this.short(value.sectionName, 'config.sectionName', 120);
    if (value.sectionKey !== undefined) {
      const sectionKey = this.string(value.sectionKey, 'config.sectionKey');
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(sectionKey))
        this.invalid(
          'COMPONENT_CONFIG_INVALID',
          'config.sectionKey must be a lowercase kebab-case identifier.',
        );
    }
    if (value.variant !== undefined)
      this.choice(value.variant, ['DEFAULT', 'TEXNOLAND'], 'config.variant');
    if (value.title !== undefined) this.short(value.title, 'config.title', 160);
    if (value.label !== undefined) this.short(value.label, 'config.label', 160);
    if (value.submitLabel !== undefined)
      this.short(value.submitLabel, 'config.submitLabel', 80);
    if (value.emptyMessage !== undefined)
      this.short(value.emptyMessage, 'config.emptyMessage', 240);
    if (value.eyebrow !== undefined)
      this.short(value.eyebrow, 'config.eyebrow', 80);
    if (value.description !== undefined)
      this.short(value.description, 'config.description', 2_000);
    if (value.body !== undefined) this.short(value.body, 'config.body', 20_000);
    if (value.imageAlt !== undefined)
      this.short(value.imageAlt, 'config.imageAlt', 240);
    if (value.alt !== undefined) this.short(value.alt, 'config.alt', 240);
    if (value.caption !== undefined)
      this.short(value.caption, 'config.caption', 500);
    if (value.brandName !== undefined)
      this.short(value.brandName, 'config.brandName', 120);
    if (value.logoAlt !== undefined)
      this.short(value.logoAlt, 'config.logoAlt', 240);
    if (value.copyright !== undefined)
      this.short(value.copyright, 'config.copyright', 500);
    if (value.successMessage !== undefined)
      this.short(value.successMessage, 'config.successMessage', 500);
    if (value.privacyText !== undefined)
      this.short(value.privacyText, 'config.privacyText', 2_000);
    for (const key of ['imageUrl', 'src', 'logoUrl'] as const) {
      if (value[key] !== undefined) this.url(value[key], `config.${key}`);
    }
    if (value.alignment !== undefined)
      this.choice(
        value.alignment,
        ['LEFT', 'CENTER', 'RIGHT'],
        'config.alignment',
      );
    if (value.fit !== undefined)
      this.choice(value.fit, ['COVER', 'CONTAIN', 'FILL'], 'config.fit');
    if (value.columns !== undefined)
      this.integer(value.columns, 1, 4, 'config.columns');
    if (value.pageSize !== undefined) {
      if (
        !Number.isInteger(value.pageSize) ||
        Number(value.pageSize) < 1 ||
        Number(value.pageSize) > 100
      )
        this.invalid(
          'COMPONENT_CONFIG_INVALID',
          'config.pageSize must be an integer between 1 and 100.',
        );
    }
    for (const key of ['showSearch', 'selectable'] as const) {
      if (value[key] !== undefined && typeof value[key] !== 'boolean')
        this.invalid(
          'COMPONENT_CONFIG_INVALID',
          `config.${key} must be boolean.`,
        );
    }
    for (const key of ['rowActions', 'actions'] as const) {
      if (value[key] !== undefined)
        result[key] = await this.actions(
          applicationId,
          allowedActions,
          value[key],
          `config.${key}`,
          true,
          dataSource,
        );
    }
    for (const key of ['successAction', 'action'] as const) {
      if (value[key] !== undefined)
        result[key] = (
          await this.actions(
            applicationId,
            this.landingActions(type, ['NAVIGATE']),
            [value[key]],
            `config.${key}`,
            type !== BuilderComponentType.IMAGE &&
              type !== BuilderComponentType.NAVBAR,
            dataSource,
          )
        )[0];
    }
    for (const key of ['primaryAction', 'secondaryAction'] as const) {
      if (value[key] !== undefined)
        result[key] = (
          await this.actions(
            applicationId,
            this.landingActions(type, ['NAVIGATE']),
            [value[key]],
            `config.${key}`,
            false,
            dataSource,
          )
        )[0];
    }
    if (type === BuilderComponentType.NAVBAR && value.items !== undefined)
      result.items = await this.actions(
        applicationId,
        this.landingActions(type, ['NAVIGATE']),
        value.items,
        'config.items',
        false,
        dataSource,
      );
    if (type === BuilderComponentType.FOOTER && value.links !== undefined)
      result.links = await this.actions(
        applicationId,
        this.landingActions(type, ['NAVIGATE']),
        value.links,
        'config.links',
        false,
        dataSource,
      );
    if (type === BuilderComponentType.FEATURES && value.items !== undefined)
      result.items = this.featureItems(value.items);
    if (type === BuilderComponentType.FAQ && value.items !== undefined)
      result.items = this.faqItems(value.items);
    if (type === BuilderComponentType.TESTIMONIALS && value.items !== undefined)
      result.items = this.testimonialItems(value.items);
    if (
      type === BuilderComponentType.CONTACT_FORM &&
      value.fields !== undefined
    )
      result.fields = this.contactFields(value.fields);
    await this.validateLandingAssets(applicationId, type, result);
    return result as Prisma.InputJsonObject;
  }

  private binding(
    type: BuilderComponentType,
    value: Record<string, unknown>,
    model: DataModelWithFields,
  ) {
    const allowed: Record<BuilderComponentType, string[]> = {
      TABLE: ['modelId', 'columns', 'filters', 'sort'],
      FORM: ['modelId', 'fields', 'mode', 'recordParam'],
      DETAIL: ['modelId', 'fields', 'recordParam'],
      STATISTIC: ['modelId', 'aggregation', 'field', 'filters'],
      HERO: [],
      TEXT: [],
      IMAGE: [],
      CTA: [],
      FEATURES: [],
      FAQ: [],
      TESTIMONIALS: [],
      CONTACT_FORM: [],
      NAVBAR: [],
      FOOTER: [],
    };
    this.keys(value, allowed[type], 'binding');
    const fields = new Map(model.fields.map((field) => [field.key, field]));
    const result: Record<string, Prisma.InputJsonValue> = {
      modelId: model.id,
    };
    if (type === BuilderComponentType.TABLE) {
      result.columns = this.fieldKeys(value.columns, fields, 'binding.columns');
      if (!result.columns.length)
        this.invalid(
          'COMPONENT_BINDING_INVALID',
          'A table requires at least one visible column.',
        );
      result.filters = this.filters(value.filters, fields);
      if (value.sort !== undefined) result.sort = this.sort(value.sort, fields);
    }
    if (type === BuilderComponentType.FORM) {
      const selected = this.fieldKeys(
        value.fields,
        fields,
        'binding.fields',
        false,
      );
      if (!selected.length)
        this.invalid(
          'COMPONENT_BINDING_INVALID',
          'A form requires at least one editable field.',
        );
      const mode =
        value.mode === undefined
          ? 'CREATE'
          : this.string(value.mode, 'binding.mode');
      if (!['CREATE', 'UPDATE'].includes(mode))
        this.invalid(
          'COMPONENT_BINDING_INVALID',
          'binding.mode must be CREATE or UPDATE.',
        );
      if (mode === 'CREATE') {
        const selectedSet = new Set(selected);
        const missing = model.fields.find(
          (field) =>
            !field.isSystem &&
            field.required &&
            field.defaultValue === null &&
            !selectedSet.has(field.key),
        );
        if (missing)
          this.invalid(
            'FORM_REQUIRED_FIELD_MISSING',
            `${missing.key} must be included in a CREATE form.`,
          );
      }
      result.fields = selected;
      result.mode = mode;
      if (mode === 'UPDATE') result.recordParam = this.param(value.recordParam);
    }
    if (type === BuilderComponentType.DETAIL) {
      result.fields = this.fieldKeys(value.fields, fields, 'binding.fields');
      if (!result.fields.length)
        this.invalid(
          'COMPONENT_BINDING_INVALID',
          'A detail component requires at least one field.',
        );
      result.recordParam = this.param(value.recordParam);
    }
    if (type === BuilderComponentType.STATISTIC) {
      const aggregation =
        value.aggregation === undefined
          ? 'COUNT'
          : this.string(value.aggregation, 'binding.aggregation');
      if (!['COUNT', 'SUM', 'AVG', 'MIN', 'MAX'].includes(aggregation))
        this.invalid(
          'COMPONENT_BINDING_INVALID',
          'Unsupported statistic aggregation.',
        );
      result.aggregation = aggregation;
      if (aggregation !== 'COUNT') {
        const fieldKey = this.string(value.field, 'binding.field');
        const field = fields.get(fieldKey);
        if (!field || !NUMERIC_TYPES.has(field.type))
          this.invalid(
            'STATISTIC_FIELD_INVALID',
            'SUM, AVG, MIN and MAX require a numeric field.',
          );
        result.field = fieldKey;
      }
      result.filters = this.filters(value.filters, fields);
    }
    return result as Prisma.InputJsonObject;
  }

  private fieldKeys(
    value: unknown,
    fields: Map<string, DataModelWithFields['fields'][number]>,
    path: string,
    allowSystem = true,
  ) {
    if (!Array.isArray(value) || value.length > 100)
      this.invalid(
        'COMPONENT_BINDING_INVALID',
        `${path} must be an array with at most 100 field keys.`,
      );
    const keys = value.map((item) => this.string(item, path));
    if (new Set(keys).size !== keys.length)
      this.invalid('COMPONENT_BINDING_INVALID', `${path} contains duplicates.`);
    const invalid = keys.find((key) => {
      const field = fields.get(key);
      return !field || (!allowSystem && field.isSystem);
    });
    if (invalid)
      this.invalid(
        'COMPONENT_FIELD_NOT_FOUND',
        `${invalid} is missing, deprecated or not editable.`,
      );
    return keys;
  }

  private filters(
    value: unknown,
    fields: Map<string, DataModelWithFields['fields'][number]>,
  ): Prisma.InputJsonArray {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > 20)
      this.invalid(
        'COMPONENT_BINDING_INVALID',
        'binding.filters must contain at most 20 filters.',
      );
    return value.map((item, index) => {
      const filter = this.object(item, `binding.filters.${index}`);
      this.keys(
        filter,
        ['field', 'operator', 'value'],
        `binding.filters.${index}`,
      );
      const fieldKey = this.string(
        filter.field,
        `binding.filters.${index}.field`,
      );
      const field = fields.get(fieldKey);
      if (
        !field ||
        !(field.indexed || field.searchable || field.sortable || field.unique)
      )
        this.invalid(
          'COMPONENT_FILTER_FIELD_INVALID',
          `${fieldKey} is not available for filtering.`,
        );
      const operator = this.string(
        filter.operator,
        `binding.filters.${index}.operator`,
      );
      if (!FILTER_OPERATORS.has(operator))
        this.invalid(
          'COMPONENT_FILTER_OPERATOR_INVALID',
          `${operator} is not supported.`,
        );
      this.filterValue(field, operator, filter.value);
      return filter as Prisma.InputJsonObject;
    });
  }

  private sort(
    value: unknown,
    fields: Map<string, DataModelWithFields['fields'][number]>,
  ) {
    const sort = this.object(value, 'binding.sort');
    this.keys(sort, ['field', 'direction'], 'binding.sort');
    const fieldKey = this.string(sort.field, 'binding.sort.field');
    const field = fields.get(fieldKey);
    if (!field || !field.sortable)
      this.invalid(
        'COMPONENT_SORT_FIELD_INVALID',
        `${fieldKey} is not sortable.`,
      );
    const direction =
      sort.direction === undefined
        ? 'ASC'
        : this.string(sort.direction, 'binding.sort.direction');
    if (!['ASC', 'DESC'].includes(direction))
      this.invalid(
        'COMPONENT_SORT_DIRECTION_INVALID',
        'Sort direction must be ASC or DESC.',
      );
    return { field: fieldKey, direction };
  }

  private filterValue(
    field: DataModelWithFields['fields'][number],
    operator: string,
    value: unknown,
  ) {
    if (operator === 'IS_NULL') return;
    if (operator === 'IN') {
      if (!Array.isArray(value) || value.length > 100)
        this.invalid(
          'COMPONENT_FILTER_VALUE_INVALID',
          'IN requires an array with at most 100 values.',
        );
      value.forEach((item) => this.scalarFilterValue(field, item));
      return;
    }
    if (
      ['CONTAINS', 'STARTS_WITH', 'ENDS_WITH'].includes(operator) &&
      (NUMERIC_TYPES.has(field.type) ||
        field.type === DataFieldType.BOOLEAN ||
        field.type === DataFieldType.DATE ||
        field.type === DataFieldType.DATETIME)
    )
      this.invalid(
        'COMPONENT_FILTER_OPERATOR_INVALID',
        'Text operators require a text-like field.',
      );
    this.scalarFilterValue(field, value);
  }

  private scalarFilterValue(
    field: DataModelWithFields['fields'][number],
    value: unknown,
  ) {
    if (NUMERIC_TYPES.has(field.type)) {
      const number = typeof value === 'number' ? value : Number(value);
      if (
        !Number.isFinite(number) ||
        (field.type === DataFieldType.INTEGER && !Number.isSafeInteger(number))
      )
        this.invalid(
          'COMPONENT_FILTER_VALUE_INVALID',
          `${field.key} requires a numeric filter value.`,
        );
      return;
    }
    if (field.type === DataFieldType.BOOLEAN) {
      if (typeof value !== 'boolean')
        this.invalid(
          'COMPONENT_FILTER_VALUE_INVALID',
          `${field.key} requires a boolean filter value.`,
        );
      return;
    }
    if (
      field.type === DataFieldType.DATE ||
      field.type === DataFieldType.DATETIME
    ) {
      if (
        typeof value !== 'string' ||
        (field.type === DataFieldType.DATE &&
          !/^\d{4}-\d{2}-\d{2}$/.test(value)) ||
        Number.isNaN(new Date(value).getTime())
      )
        this.invalid(
          'COMPONENT_FILTER_VALUE_INVALID',
          `${field.key} requires a valid date filter value.`,
        );
      return;
    }
    if (typeof value !== 'string')
      this.invalid(
        'COMPONENT_FILTER_VALUE_INVALID',
        `${field.key} requires a text filter value.`,
      );
  }

  private featureItems(value: unknown): Prisma.InputJsonArray {
    const items = this.boundedArray(value, 24, 'config.items');
    return items.map((item, index) => {
      const path = `config.items.${index}`;
      const input = this.object(item, path);
      this.keys(input, ['icon', 'title', 'description'], path);
      const result: Record<string, Prisma.InputJsonValue> = {
        title: this.short(input.title, `${path}.title`, 160),
      };
      if (input.icon !== undefined)
        result.icon = this.short(input.icon, `${path}.icon`, 64);
      if (input.description !== undefined)
        result.description = this.short(
          input.description,
          `${path}.description`,
          500,
        );
      return result;
    });
  }

  private faqItems(value: unknown): Prisma.InputJsonArray {
    const items = this.boundedArray(value, 30, 'config.items');
    return items.map((item, index) => {
      const path = `config.items.${index}`;
      const input = this.object(item, path);
      this.keys(input, ['question', 'answer'], path);
      return {
        question: this.short(input.question, `${path}.question`, 240),
        answer: this.short(input.answer, `${path}.answer`, 4_000),
      };
    });
  }

  private testimonialItems(value: unknown): Prisma.InputJsonArray {
    const items = this.boundedArray(value, 24, 'config.items');
    return items.map((item, index) => {
      const path = `config.items.${index}`;
      const input = this.object(item, path);
      this.keys(
        input,
        ['quote', 'name', 'role', 'avatarUrl', 'avatarAssetId'],
        path,
      );
      const result: Record<string, Prisma.InputJsonValue> = {
        quote: this.short(input.quote, `${path}.quote`, 1_500),
        name: this.short(input.name, `${path}.name`, 120),
      };
      if (input.role !== undefined)
        result.role = this.short(input.role, `${path}.role`, 160);
      if (input.avatarUrl !== undefined)
        result.avatarUrl = this.url(input.avatarUrl, `${path}.avatarUrl`);
      if (input.avatarAssetId !== undefined)
        result.avatarAssetId = this.uuid(
          input.avatarAssetId,
          `${path}.avatarAssetId`,
        );
      return result;
    });
  }

  private async validateLandingAssets(
    applicationId: string,
    type: BuilderComponentType,
    config: Record<string, unknown>,
  ) {
    const ids: string[] = [];
    const add = (value: unknown, path: string) => {
      if (value !== undefined && value !== null && value !== '')
        ids.push(this.uuid(value, path));
    };
    if (type === BuilderComponentType.NAVBAR)
      add(config.logoAssetId, 'config.logoAssetId');
    if (type === BuilderComponentType.HERO)
      add(config.imageAssetId, 'config.imageAssetId');
    if (type === BuilderComponentType.IMAGE)
      add(config.assetId, 'config.assetId');
    if (type === BuilderComponentType.TESTIMONIALS)
      (Array.isArray(config.items) ? config.items : []).forEach((item, index) =>
        add(
          this.object(item, `config.items.${index}`).avatarAssetId,
          `config.items.${index}.avatarAssetId`,
        ),
      );
    const uniqueIds = [...new Set(ids)];
    if (!uniqueIds.length) return;
    const count = await this.prisma.fileAsset.count({
      where: {
        id: { in: uniqueIds },
        applicationId,
        status: FileAssetStatus.READY,
        access: FileAssetAccess.APPLICATION_PUBLIC,
        deletedAt: null,
        mimeType: { startsWith: 'image/' },
      },
    });
    if (count !== uniqueIds.length)
      this.invalid(
        'LANDING_IMAGE_ASSET_INVALID',
        'Landing media must use ready public image files from this application.',
      );
  }

  private contactFields(value: unknown): Prisma.InputJsonArray {
    const fields = this.boundedArray(value, 20, 'config.fields');
    const keys = new Set<string>();
    return fields.map((item, index) => {
      const path = `config.fields.${index}`;
      const input = this.object(item, path);
      this.keys(
        input,
        ['key', 'label', 'type', 'required', 'placeholder', 'options'],
        path,
      );
      const key = this.string(input.key, `${path}.key`);
      if (!/^[a-z][a-zA-Z0-9_]{0,63}$/.test(key))
        this.invalid(
          'COMPONENT_CONFIG_INVALID',
          `${path}.key must be a safe field key.`,
        );
      if (keys.has(key))
        this.invalid(
          'COMPONENT_CONFIG_INVALID',
          'config.fields contains duplicate field keys.',
        );
      keys.add(key);
      const type = this.choice(
        input.type,
        ['TEXT', 'EMAIL', 'TEL', 'TEXTAREA', 'SELECT', 'CHECKBOX'],
        `${path}.type`,
      );
      const result: Record<string, Prisma.InputJsonValue> = {
        key,
        label: this.short(input.label, `${path}.label`, 120),
        type,
        required:
          input.required === undefined
            ? false
            : this.boolean(input.required, `${path}.required`),
      };
      if (input.placeholder !== undefined)
        result.placeholder = this.short(
          input.placeholder,
          `${path}.placeholder`,
          160,
        );
      if (type === 'SELECT') {
        const options = this.boundedArray(
          input.options,
          50,
          `${path}.options`,
        ).map((option, optionIndex) =>
          this.short(option, `${path}.options.${optionIndex}`, 120),
        );
        if (new Set(options).size !== options.length)
          this.invalid(
            'COMPONENT_CONFIG_INVALID',
            `${path}.options contains duplicates.`,
          );
        result.options = options;
      } else if (input.options !== undefined) {
        this.invalid(
          'COMPONENT_CONFIG_INVALID',
          `${path}.options is only supported for SELECT fields.`,
        );
      }
      return result;
    });
  }

  private async actions(
    applicationId: string,
    allowed: string[],
    value: unknown,
    path: string,
    allowAccessPolicy: boolean,
    dataSource: 'MODEL' | 'NONE',
  ) {
    if (!Array.isArray(value) || value.length > 20)
      this.invalid(
        'COMPONENT_ACTION_INVALID',
        `${path} must contain at most 20 typed actions.`,
      );
    const actions: Array<Record<string, unknown> & { type: string }> =
      value.map((item, index) => {
        const action = this.object(item, `${path}.${index}`);
        this.keys(
          action,
          [
            'type',
            'label',
            'targetPageId',
            'targetSectionKey',
            'url',
            'newTab',
            ...(allowAccessPolicy ? ['accessPolicy'] : []),
          ],
          `${path}.${index}`,
        );
        const type = this.string(action.type, `${path}.${index}.type`);
        if (!allowed.includes(type))
          this.invalid(
            'COMPONENT_ACTION_INVALID',
            `${type} is not allowed for this component.`,
          );
        if (action.label !== undefined)
          this.short(action.label, `${path}.${index}.label`, 80);
        if (type === 'SCROLL_SECTION') {
          const sectionKey = this.string(
            action.targetSectionKey,
            `${path}.${index}.targetSectionKey`,
          );
          if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(sectionKey))
            this.invalid(
              'COMPONENT_ACTION_INVALID',
              `${path}.${index}.targetSectionKey must be kebab-case.`,
            );
        }
        if (type === 'OPEN_URL') {
          const url = this.string(action.url, `${path}.${index}.url`);
          if (!/^https?:\/\//i.test(url))
            this.invalid(
              'COMPONENT_ACTION_INVALID',
              `${path}.${index}.url must use http or https.`,
            );
          if (action.newTab !== undefined && typeof action.newTab !== 'boolean')
            this.invalid(
              'COMPONENT_ACTION_INVALID',
              `${path}.${index}.newTab must be boolean.`,
            );
        }
        return { ...action, type };
      });
    const targetIds = actions
      .filter(({ type }) =>
        ['NAVIGATE', 'OPEN_DETAIL', 'OPEN_FORM'].includes(type),
      )
      .map((action, index) =>
        this.string(action.targetPageId, `${path}.${index}.targetPageId`),
      );
    if (targetIds.length) {
      const count = await this.prisma.builderPage.count({
        where: {
          applicationId,
          id: { in: [...new Set(targetIds)] },
          deletedAt: null,
          panel: {
            surfaceType:
              dataSource === 'NONE'
                ? ApplicationPanelSurfaceType.LANDING
                : ApplicationPanelSurfaceType.DASHBOARD,
          },
        },
      });
      if (count !== new Set(targetIds).size)
        this.invalid(
          'COMPONENT_ACTION_TARGET_INVALID',
          'One or more action target pages do not belong to this application.',
        );
    }
    return actions as Prisma.InputJsonObject[];
  }

  private landingActions(type: BuilderComponentType, fallback: string[]) {
    return new Set<BuilderComponentType>([
      BuilderComponentType.HERO,
      BuilderComponentType.IMAGE,
      BuilderComponentType.CTA,
      BuilderComponentType.NAVBAR,
      BuilderComponentType.FOOTER,
    ]).has(type)
      ? [
          'NAVIGATE',
          'SCROLL_SECTION',
          'AUTH_LOGIN',
          'AUTH_REGISTER',
          'OPEN_URL',
        ]
      : fallback;
  }

  private boundedArray(value: unknown, max: number, path: string): unknown[] {
    if (!Array.isArray(value) || value.length < 1 || value.length > max)
      this.invalid(
        'COMPONENT_CONFIG_INVALID',
        `${path} must contain between 1 and ${max} items.`,
      );
    return value as unknown[];
  }

  private boolean(value: unknown, path: string) {
    if (typeof value !== 'boolean')
      this.invalid('COMPONENT_CONFIG_INVALID', `${path} must be boolean.`);
    return value;
  }

  private integer(value: unknown, min: number, max: number, path: string) {
    if (!Number.isInteger(value) || Number(value) < min || Number(value) > max)
      this.invalid(
        'COMPONENT_CONFIG_INVALID',
        `${path} must be an integer between ${min} and ${max}.`,
      );
    return Number(value);
  }

  private choice(value: unknown, choices: string[], path: string) {
    const selected = this.string(value, path);
    if (!choices.includes(selected))
      this.invalid(
        'COMPONENT_CONFIG_INVALID',
        `${path} must be one of: ${choices.join(', ')}.`,
      );
    return selected;
  }

  private url(value: unknown, path: string) {
    const text = this.short(value, path, 2_048);
    if (/^\/(?!\/)/.test(text)) return text;
    try {
      const url = new URL(text);
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password
      )
        throw new Error('unsafe');
      return text;
    } catch {
      this.invalid(
        'COMPONENT_CONFIG_INVALID',
        `${path} must be an HTTP(S) URL or an absolute application path.`,
      );
    }
  }

  private param(value: unknown) {
    const param = value ?? 'recordId';
    if (typeof param !== 'string' || !/^[a-z][a-zA-Z0-9]*$/.test(param))
      this.invalid(
        'COMPONENT_RECORD_PARAM_INVALID',
        'recordParam must be a safe route parameter name.',
      );
    return param;
  }

  private keys(
    value: Record<string, unknown>,
    allowed: string[],
    path: string,
  ) {
    const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
    if (unknown.length)
      this.invalid(
        'COMPONENT_CONFIG_UNKNOWN_KEYS',
        `${path} contains unsupported keys: ${unknown.join(', ')}.`,
      );
  }

  private object(value: unknown, path: string): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      this.invalid('COMPONENT_BINDING_INVALID', `${path} must be an object.`);
    return value as Record<string, unknown>;
  }

  private string(value: unknown, path: string) {
    if (typeof value !== 'string' || !value.trim())
      this.invalid('COMPONENT_BINDING_INVALID', `${path} must be a string.`);
    return value;
  }

  private uuid(value: unknown, path: string) {
    const text = this.string(value, path);
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        text,
      )
    )
      this.invalid('COMPONENT_CONFIG_INVALID', `${path} must be a UUID.`);
    return text;
  }

  private short(value: unknown, path: string, max: number) {
    const text = this.string(value, path);
    if (text.length > max)
      this.invalid(
        'COMPONENT_CONFIG_INVALID',
        `${path} cannot exceed ${max} characters.`,
      );
    return text;
  }

  private invalid(code: string, message: string): never {
    throw new BadRequestException({ code, message });
  }
}
