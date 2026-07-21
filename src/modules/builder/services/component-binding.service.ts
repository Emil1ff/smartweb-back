import { BadRequestException, Injectable } from '@nestjs/common';
import { BuilderComponentType, DataFieldType, Prisma } from '@prisma/client';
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
    const config = await this.config(
      input.applicationId,
      definition.actions,
      input.type,
      input.config,
    );
    const binding = this.binding(input.type, input.binding, model);
    return { config, binding, model };
  }

  private async config(
    applicationId: string,
    allowedActions: string[],
    type: BuilderComponentType,
    value: Record<string, unknown>,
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
    };
    this.keys(value, allowed[type], 'config');
    const result = { ...value };
    if (value.title !== undefined) this.short(value.title, 'config.title', 160);
    if (value.label !== undefined) this.short(value.label, 'config.label', 160);
    if (value.submitLabel !== undefined)
      this.short(value.submitLabel, 'config.submitLabel', 80);
    if (value.emptyMessage !== undefined)
      this.short(value.emptyMessage, 'config.emptyMessage', 240);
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
        );
    }
    for (const key of ['successAction', 'action'] as const) {
      if (value[key] !== undefined)
        result[key] = (
          await this.actions(
            applicationId,
            ['NAVIGATE'],
            [value[key]],
            `config.${key}`,
          )
        )[0];
    }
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

  private async actions(
    applicationId: string,
    allowed: string[],
    value: unknown,
    path: string,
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
          ['type', 'label', 'targetPageId', 'accessPolicy'],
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
