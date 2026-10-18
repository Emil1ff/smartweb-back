import { createHash } from 'node:crypto';
import { BadRequestException, Injectable } from '@nestjs/common';
import {
  ApplicationStatus,
  DataFieldType,
  DataModelStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationRuntimePolicyService } from '@/modules/application-access/policies/application-runtime-policy.service';
import { publishedSchemaSnapshot } from '@/modules/publishing/services/published-release';

type Field = Prisma.DataFieldGetPayload<Record<string, never>>;
export type RecordPermissionAction =
  'View' | 'Create' | 'Update' | 'Delete' | 'Export';

@Injectable()
export class RecordSchemaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runtime: ApplicationRuntimePolicyService,
  ) {}

  async resolve(
    actor: AuthenticatedUser,
    applicationId: string,
    modelKey: string,
    action: RecordPermissionAction,
  ) {
    const scope = await this.runtime.resolve(actor, applicationId);
    const { application } = scope;
    if (
      application.status !== ApplicationStatus.ACTIVE ||
      application.publishedVersion < 1
    )
      throw new BadRequestException({
        code: 'APPLICATION_NOT_ACTIVE',
        message: 'Application records are available only after publishing.',
      });
    const release = await this.prisma.publishedVersion.findUnique({
      where: {
        applicationId_version: {
          applicationId,
          version: application.publishedVersion,
        },
      },
      select: { schemaSnapshot: true, version: true },
    });
    const schema = publishedSchemaSnapshot(release?.schemaSnapshot);
    if (!schema)
      throw new BadRequestException({
        code: 'RUNTIME_RELEASE_SCHEMA_MISSING',
        message: 'The active application release has no valid schema.',
      });
    const model = schema.models.find(
      (item) =>
        item.key === modelKey &&
        item.status === DataModelStatus.ACTIVE &&
        item.deletedAt === null,
    );
    if (!model)
      throw new BadRequestException({
        code: 'RUNTIME_MODEL_NOT_ACTIVE',
        message:
          'The model must be published and active before storing records.',
      });
    const relations = schema.relations.filter(
      (relation) =>
        relation.deletedAt === null &&
        (relation.sourceModelId === model.id ||
          relation.targetModelId === model.id),
    );
    const relationKeys = new Set(
      relations.map((relation) =>
        relation.sourceModelId === model.id
          ? relation.sourceKey
          : relation.targetKey,
      ),
    );
    const runtimeModel = {
      ...model,
      fields: model.fields.filter(({ key }) => !relationKeys.has(key)),
    };
    const permissionCode = `${model.key}.${action}`;
    if (action === 'Create' || action === 'Update' || action === 'Delete')
      this.runtime.assertMutationAccess(scope);
    this.runtime.assertPermission(scope, permissionCode);
    return {
      application,
      model: runtimeModel,
      role: scope.isOwner ? 'APPLICATION_OWNER' : undefined,
      membership: scope.membership,
      recordScopes: scope.recordScopes[permissionCode] ?? [],
      runtimeScope: scope,
      schema,
      releaseVersion: release!.version,
    };
  }

  normalize(data: Record<string, unknown>, fields: Field[], partial = false) {
    const userFields = fields.filter(({ isSystem }) => !isSystem);
    const byKey = new Map(userFields.map((field) => [field.key, field]));
    const unknown = Object.keys(data).filter((key) => !byKey.has(key));
    if (unknown.length)
      this.invalid(
        'UNKNOWN_RECORD_FIELDS',
        `Unknown or protected fields: ${unknown.join(', ')}`,
      );

    const normalized: Record<string, Prisma.JsonValue> = {};
    for (const field of userFields) {
      let value = data[field.key];
      if (value === undefined && !partial && field.defaultValue !== null)
        value = field.defaultValue;
      if (value === undefined) {
        if (!partial && field.required)
          this.invalid('REQUIRED_RECORD_FIELD', `${field.key} is required.`);
        continue;
      }
      if (value === null) {
        if (field.required)
          this.invalid('REQUIRED_RECORD_FIELD', `${field.key} cannot be null.`);
        normalized[field.key] = null;
        continue;
      }
      normalized[field.key] = this.value(field, value);
    }
    return normalized;
  }

  indexValue(field: Field, value: Prisma.JsonValue) {
    if (value === null || value === undefined) return null;
    const base = {
      fieldId: field.id,
      textValue: null as string | null,
      normalizedValue: null as string | null,
      numberValue: null as string | null,
      booleanValue: null as boolean | null,
      dateTimeValue: null as Date | null,
    };
    if (this.numeric(field.type))
      base.numberValue =
        typeof value === 'number' ? value.toString() : JSON.stringify(value);
    else if (field.type === DataFieldType.BOOLEAN)
      base.booleanValue = value === true;
    else if (
      field.type === DataFieldType.DATE ||
      field.type === DataFieldType.DATETIME
    )
      base.dateTimeValue = new Date(
        field.type === DataFieldType.DATE
          ? `${value as string}T00:00:00.000Z`
          : (value as string),
      );
    else {
      base.textValue = Array.isArray(value)
        ? (value as string[]).join(' ')
        : typeof value === 'string'
          ? value
          : JSON.stringify(value);
      base.normalizedValue = base.textValue.toLocaleLowerCase('en-US');
    }
    return base;
  }

  uniqueHash(value: Prisma.JsonValue) {
    const canonical = Array.isArray(value)
      ? JSON.stringify([...value].sort())
      : JSON.stringify(value);
    return createHash('sha256').update(canonical).digest('hex');
  }

  private value(field: Field, input: unknown): Prisma.JsonValue {
    const fail = () =>
      this.invalid(
        'RECORD_FIELD_TYPE_INVALID',
        `${field.key} is not a valid ${field.type} value.`,
      );
    const string = () => {
      if (typeof input !== 'string') return fail();
      const validation = this.object(field.validation);
      if (
        typeof validation.minLength === 'number' &&
        input.length < validation.minLength
      )
        fail();
      if (
        typeof validation.maxLength === 'number' &&
        input.length > validation.maxLength
      )
        fail();
      if (typeof validation.pattern === 'string') {
        try {
          if (!new RegExp(validation.pattern, 'u').test(input)) fail();
        } catch {
          this.invalid(
            'FIELD_VALIDATION_CONFIG_INVALID',
            `${field.key} has an invalid pattern.`,
          );
        }
      }
      return input;
    };
    switch (field.type) {
      case DataFieldType.TEXT:
      case DataFieldType.LONG_TEXT:
      case DataFieldType.RICH_TEXT:
      case DataFieldType.PHONE:
      case DataFieldType.IMAGE:
      case DataFieldType.FILE:
        return string();
      case DataFieldType.EMAIL: {
        const value = string().toLocaleLowerCase('en-US');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return fail();
        return value;
      }
      case DataFieldType.URL: {
        const value = string();
        try {
          const url = new URL(value);
          if (!['http:', 'https:'].includes(url.protocol)) return fail();
          return url.toString();
        } catch {
          return fail();
        }
      }
      case DataFieldType.INTEGER:
        if (typeof input !== 'number' || !Number.isSafeInteger(input))
          return fail();
        return input;
      case DataFieldType.DECIMAL:
      case DataFieldType.CURRENCY:
      case DataFieldType.PERCENT: {
        const number = typeof input === 'number' ? input : Number(input);
        if (!Number.isFinite(number)) return fail();
        const validation = this.object(field.validation);
        if (typeof validation.min === 'number' && number < validation.min)
          return fail();
        if (typeof validation.max === 'number' && number > validation.max)
          return fail();
        return number;
      }
      case DataFieldType.BOOLEAN:
        if (typeof input !== 'boolean') return fail();
        return input;
      case DataFieldType.DATE:
        if (typeof input !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input))
          return fail();
        if (Number.isNaN(new Date(`${input}T00:00:00.000Z`).getTime()))
          return fail();
        return input;
      case DataFieldType.DATETIME: {
        if (typeof input !== 'string') return fail();
        const date = new Date(input);
        if (Number.isNaN(date.getTime())) return fail();
        return date.toISOString();
      }
      case DataFieldType.TIME:
        if (
          typeof input !== 'string' ||
          !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(input)
        )
          return fail();
        return input;
      case DataFieldType.SELECT: {
        const value = string();
        this.option(field, value);
        return value;
      }
      case DataFieldType.MULTI_SELECT:
      case DataFieldType.MULTIPLE_FILES: {
        if (
          !Array.isArray(input) ||
          input.some((item) => typeof item !== 'string')
        )
          return fail();
        const values = input as string[];
        if (field.type === DataFieldType.MULTI_SELECT)
          values.forEach((value) => this.option(field, value));
        return [...new Set(values)];
      }
      case DataFieldType.RELATION:
        this.invalid(
          'RELATION_FIELD_DIRECT_WRITE',
          `${field.key} must be written through relation inputs.`,
        );
    }
  }

  private option(field: Field, value: string) {
    const options = this.object(field.validation).options;
    if (Array.isArray(options) && !options.includes(value))
      this.invalid(
        'RECORD_FIELD_OPTION_INVALID',
        `${value} is not allowed for ${field.key}.`,
      );
  }

  private numeric(type: DataFieldType) {
    return (
      type === DataFieldType.INTEGER ||
      type === DataFieldType.DECIMAL ||
      type === DataFieldType.CURRENCY ||
      type === DataFieldType.PERCENT
    );
  }

  private object(value: Prisma.JsonValue): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value
      : {};
  }

  private invalid(code: string, message: string): never {
    throw new BadRequestException({ code, message });
  }
}
