import { BadRequestException, Injectable } from '@nestjs/common';
import { DataFieldType, Prisma } from '@prisma/client';
import type { ApplicationRecord } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  AggregateRecordsDto,
  QueryRecordsDto,
  RecordAggregation,
  RecordFilterDto,
  RecordFilterOperator,
} from '@/modules/records/dto/record.dto';
import { RecordAccessService } from '@/modules/records/services/record-access.service';
import { RecordSchemaService } from '@/modules/records/services/record-schema.service';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';

type Field = Prisma.DataFieldGetPayload<Record<string, never>>;

@Injectable()
export class RecordQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly schema: RecordSchemaService,
    private readonly access: RecordAccessService,
  ) {}

  async query(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    modelKey: string,
    dto: QueryRecordsDto,
  ) {
    const { model, role, recordScopes } = await this.schema.resolve(
      actor,
      applicationId,
      modelKey,
      'View',
    );
    const fields = new Map(model.fields.map((field) => [field.key, field]));
    const where: Prisma.ApplicationRecordWhereInput = {
      applicationId,
      modelId: model.id,
      deletedAt: null,
      ...this.access.scope(actor, role, model.ownershipMode, recordScopes),
      AND: dto.filters.map((filter) => this.filter(filter, fields)),
      ...(dto.search
        ? {
            indexValues: {
              some: {
                fieldId: {
                  in: model.fields
                    .filter(({ searchable }) => searchable)
                    .map(({ id }) => id),
                },
                normalizedValue: {
                  contains: dto.search.toLocaleLowerCase('en-US'),
                },
              },
            },
          }
        : {}),
    };
    const total = await this.prisma.applicationRecord.count({ where });
    const skip = (dto.page - 1) * dto.limit;
    let records: ApplicationRecord[];
    if (!dto.sort || ['created_at', 'updated_at', 'id'].includes(dto.sort)) {
      const key =
        dto.sort === 'created_at'
          ? 'createdAt'
          : dto.sort === 'id'
            ? 'id'
            : 'updatedAt';
      records = await this.prisma.applicationRecord.findMany({
        where,
        orderBy: [{ [key]: dto.direction.toLowerCase() }, { id: 'asc' }],
        skip,
        take: dto.limit,
      });
    } else {
      const field = fields.get(dto.sort);
      if (!field || !field.sortable)
        this.invalid(
          'RECORD_SORT_FIELD_INVALID',
          'Sort field is not allow-listed as sortable.',
        );
      const column = this.column(field);
      const withValue: Prisma.ApplicationRecordWhereInput = {
        AND: [where, { indexValues: { some: { fieldId: field.id } } }],
      };
      const indexedCount = await this.prisma.applicationRecord.count({
        where: withValue,
      });
      const values = await this.prisma.recordIndexValue.findMany({
        where: {
          applicationId,
          modelId: model.id,
          fieldId: field.id,
          record: { is: where },
        },
        orderBy: [
          { [column]: dto.direction.toLowerCase() },
          { recordId: 'asc' },
        ],
        skip: Math.min(skip, indexedCount),
        take: skip < indexedCount ? dto.limit : 0,
        select: { recordId: true },
      });
      const ids = values.map(({ recordId }) => recordId);
      const rows = await this.prisma.applicationRecord.findMany({
        where: { id: { in: ids } },
      });
      const byId = new Map(rows.map((record) => [record.id, record]));
      records = ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
      const remaining = dto.limit - records.length;
      if (remaining > 0) {
        const missing = await this.prisma.applicationRecord.findMany({
          where: {
            AND: [where, { indexValues: { none: { fieldId: field.id } } }],
          },
          orderBy: [{ id: 'asc' }],
          skip: Math.max(0, skip - indexedCount),
          take: remaining,
        });
        records.push(...missing);
      }
    }
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'records.list.retrieved',
      domain: 'records',
      data: {
        records: records.map((record) => ({
          id: record.id,
          ...this.schema.project(record.data, model.fields),
          ownerId: record.ownerId,
          assignedTo: record.assignedTo,
          schemaVersion: record.schemaVersion,
          version: record.version,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
        })),
        pagination: {
          page: dto.page,
          limit: dto.limit,
          total,
          pages: Math.ceil(total / dto.limit),
        },
      },
    });
  }

  async aggregate(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    modelKey: string,
    dto: AggregateRecordsDto,
  ) {
    const { model, role, recordScopes } = await this.schema.resolve(
      actor,
      applicationId,
      modelKey,
      'View',
    );
    const fields = new Map(model.fields.map((field) => [field.key, field]));
    const recordWhere: Prisma.ApplicationRecordWhereInput = {
      applicationId,
      modelId: model.id,
      deletedAt: null,
      ...this.access.scope(actor, role, model.ownershipMode, recordScopes),
      AND: dto.filters.map((filter) => this.filter(filter, fields)),
    };
    if (dto.aggregation === RecordAggregation.COUNT) {
      const value = await this.prisma.applicationRecord.count({
        where: recordWhere,
      });
      return this.aggregateResponse(lang, dto.aggregation, null, value);
    }
    if (!dto.field)
      this.invalid(
        'RECORD_AGGREGATION_FIELD_REQUIRED',
        `${dto.aggregation} requires a numeric field.`,
      );
    const field = fields.get(dto.field);
    if (!field || !this.numeric(field.type) || !field.indexed)
      this.invalid(
        'RECORD_AGGREGATION_FIELD_INVALID',
        'Aggregation field must be numeric and indexed.',
      );
    const where: Prisma.RecordIndexValueWhereInput = {
      applicationId,
      modelId: model.id,
      fieldId: field.id,
      record: { is: recordWhere },
    };
    let value: Prisma.Decimal | null;
    if (dto.aggregation === RecordAggregation.SUM) {
      const result = await this.prisma.recordIndexValue.aggregate({
        where,
        _sum: { numberValue: true },
      });
      value = result._sum.numberValue;
    } else if (dto.aggregation === RecordAggregation.AVG) {
      const result = await this.prisma.recordIndexValue.aggregate({
        where,
        _avg: { numberValue: true },
      });
      value = result._avg.numberValue;
    } else if (dto.aggregation === RecordAggregation.MIN) {
      const result = await this.prisma.recordIndexValue.aggregate({
        where,
        _min: { numberValue: true },
      });
      value = result._min.numberValue;
    } else {
      const result = await this.prisma.recordIndexValue.aggregate({
        where,
        _max: { numberValue: true },
      });
      value = result._max.numberValue;
    }
    return this.aggregateResponse(
      lang,
      dto.aggregation,
      field.key,
      value?.toString() ?? null,
    );
  }

  private filter(
    filter: RecordFilterDto,
    fields: Map<string, Field>,
  ): Prisma.ApplicationRecordWhereInput {
    const field = fields.get(filter.field);
    if (
      !field ||
      !(field.indexed || field.searchable || field.sortable || field.unique)
    )
      this.invalid(
        'RECORD_FILTER_FIELD_INVALID',
        `${filter.field} is not allow-listed for filtering.`,
      );
    if (filter.operator === RecordFilterOperator.IS_NULL)
      return { indexValues: { none: { fieldId: field.id } } };
    const condition = this.condition(field, filter.operator, filter.value);
    if (filter.operator === RecordFilterOperator.NE)
      return {
        NOT: { indexValues: { some: { fieldId: field.id, ...condition } } },
      };
    return { indexValues: { some: { fieldId: field.id, ...condition } } };
  }

  private condition(
    field: Field,
    operator: RecordFilterOperator,
    value: unknown,
  ): Prisma.RecordIndexValueWhereInput {
    const column = this.column(field);
    if (operator === RecordFilterOperator.IN) {
      if (!Array.isArray(value) || value.length > 100)
        this.invalid(
          'RECORD_FILTER_VALUE_INVALID',
          'IN requires an array with at most 100 values.',
        );
      return {
        [column]: { in: value.map((item) => this.filterValue(field, item)) },
      };
    }
    const normalized = this.filterValue(field, value);
    const mapping: Partial<Record<RecordFilterOperator, string>> = {
      [RecordFilterOperator.EQ]: 'equals',
      [RecordFilterOperator.NE]: 'equals',
      [RecordFilterOperator.CONTAINS]: 'contains',
      [RecordFilterOperator.STARTS_WITH]: 'startsWith',
      [RecordFilterOperator.ENDS_WITH]: 'endsWith',
      [RecordFilterOperator.GT]: 'gt',
      [RecordFilterOperator.GTE]: 'gte',
      [RecordFilterOperator.LT]: 'lt',
      [RecordFilterOperator.LTE]: 'lte',
    };
    const prismaOperator = mapping[operator];
    if (!prismaOperator)
      this.invalid(
        'RECORD_FILTER_OPERATOR_INVALID',
        'Filter operator is not supported.',
      );
    if (
      ['contains', 'startsWith', 'endsWith'].includes(prismaOperator) &&
      column !== 'normalizedValue'
    )
      this.invalid(
        'RECORD_FILTER_OPERATOR_INVALID',
        'Text operators require a text-like field.',
      );
    return { [column]: { [prismaOperator]: normalized } };
  }

  private filterValue(field: Field, value: unknown) {
    if (this.numeric(field.type)) {
      const number = typeof value === 'number' ? value : Number(value);
      if (
        !Number.isFinite(number) ||
        (field.type === DataFieldType.INTEGER && !Number.isSafeInteger(number))
      )
        this.invalid(
          'RECORD_FILTER_VALUE_INVALID',
          'Numeric filter value is invalid.',
        );
      return String(number);
    }
    if (field.type === DataFieldType.BOOLEAN) {
      if (typeof value !== 'boolean')
        this.invalid(
          'RECORD_FILTER_VALUE_INVALID',
          'Boolean filter value is invalid.',
        );
      return value;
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
          'RECORD_FILTER_VALUE_INVALID',
          'Date filter value is invalid.',
        );
      return new Date(
        field.type === DataFieldType.DATE ? `${value}T00:00:00.000Z` : value,
      );
    }
    if (typeof value !== 'string')
      this.invalid(
        'RECORD_FILTER_VALUE_INVALID',
        'Text filter value is invalid.',
      );
    return value.toLocaleLowerCase('en-US');
  }

  private column(field: Field) {
    if (this.numeric(field.type)) return 'numberValue' as const;
    if (field.type === DataFieldType.BOOLEAN) return 'booleanValue' as const;
    if (
      field.type === DataFieldType.DATE ||
      field.type === DataFieldType.DATETIME
    )
      return 'dateTimeValue' as const;
    return 'normalizedValue' as const;
  }

  private numeric(type: DataFieldType) {
    return (
      type === DataFieldType.INTEGER ||
      type === DataFieldType.DECIMAL ||
      type === DataFieldType.CURRENCY ||
      type === DataFieldType.PERCENT
    );
  }

  private object(value: Prisma.JsonValue): Record<string, Prisma.JsonValue> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, Prisma.JsonValue>)
      : {};
  }

  private aggregateResponse(
    lang: string,
    aggregation: RecordAggregation,
    field: string | null,
    value: number | string | null,
  ) {
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'records.aggregate.retrieved',
      domain: 'records',
      data: { aggregation, field, value },
    });
  }

  private invalid(code: string, message: string): never {
    throw new BadRequestException({ code, message });
  }
}
