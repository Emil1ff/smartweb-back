import { createHash } from 'node:crypto';
import { BadRequestException, Injectable } from '@nestjs/common';
import { DataFieldType, Prisma } from '@prisma/client';
import { RE2JS } from 're2js';

export type RecordFieldDefinition = {
  id: string;
  key: string;
  type: DataFieldType;
  required: boolean;
  unique: boolean;
  indexed: boolean;
  searchable: boolean;
  sortable: boolean;
  isSystem: boolean;
  defaultValue: Prisma.JsonValue | null;
  validation: Prisma.JsonValue | null;
};

type ValidationFieldDefinition = Pick<
  RecordFieldDefinition,
  'key' | 'type' | 'validation'
>;

type ValidatedFieldValidation = {
  minLength?: number;
  maxLength?: number;
  pattern?: RE2JS;
  min?: number;
  max?: number;
  options?: ReadonlySet<string>;
};

const MAX_PATTERN_LENGTH = 256;
const MAX_COMPILED_PATTERN_CACHE = 256;
const MAX_SELECT_OPTIONS = 1_000;
const MAX_SELECT_OPTION_LENGTH = 500;
const compiledPatterns = new Map<string, RE2JS>();
const stringValidationTypes = new Set<DataFieldType>([
  DataFieldType.TEXT,
  DataFieldType.LONG_TEXT,
  DataFieldType.RICH_TEXT,
  DataFieldType.PHONE,
  DataFieldType.EMAIL,
  DataFieldType.URL,
  DataFieldType.FILE,
  DataFieldType.IMAGE,
]);
const numericValidationTypes = new Set<DataFieldType>([
  DataFieldType.INTEGER,
  DataFieldType.DECIMAL,
  DataFieldType.CURRENCY,
  DataFieldType.PERCENT,
]);

const validationConfigInvalid = (fieldKey: string, detail: string): never => {
  throw new BadRequestException({
    code: 'FIELD_VALIDATION_CONFIG_INVALID',
    message: `${fieldKey} has an invalid validation configuration: ${detail}`,
  });
};

const compiledPattern = (fieldKey: string, pattern: string) => {
  const cached = compiledPatterns.get(pattern);
  if (cached) return cached;
  if (pattern.length > MAX_PATTERN_LENGTH)
    validationConfigInvalid(
      fieldKey,
      `pattern must not exceed ${MAX_PATTERN_LENGTH} characters.`,
    );
  // RE2 executes accepted patterns in linear time. This extra policy guard
  // rejects the most common nested-repetition typo rather than silently
  // accepting a pattern that would be dangerous in other regex consumers.
  if (/\([^)]*[*+]\s*\)[*+{]/u.test(pattern))
    validationConfigInvalid(fieldKey, 'nested repetition is not supported.');
  const compiled = (() => {
    try {
      return RE2JS.compile(pattern);
    } catch {
      return validationConfigInvalid(
        fieldKey,
        'pattern is invalid or uses unsupported syntax.',
      );
    }
  })();
  if (compiledPatterns.size >= MAX_COMPILED_PATTERN_CACHE) {
    const oldest = compiledPatterns.keys().next().value as string | undefined;
    if (oldest !== undefined) compiledPatterns.delete(oldest);
  }
  compiledPatterns.set(pattern, compiled);
  return compiled;
};

const validationConfig = (
  field: ValidationFieldDefinition,
): ValidatedFieldValidation => {
  if (field.validation === null) return {};
  if (typeof field.validation !== 'object' || Array.isArray(field.validation))
    validationConfigInvalid(field.key, 'validation must be an object.');
  const validation = field.validation as Record<string, unknown>;
  const allowed = stringValidationTypes.has(field.type)
    ? new Set(['minLength', 'maxLength', 'pattern'])
    : numericValidationTypes.has(field.type)
      ? new Set(['min', 'max'])
      : field.type === DataFieldType.SELECT ||
          field.type === DataFieldType.MULTI_SELECT
        ? new Set(['options'])
        : new Set<string>();
  if (Object.keys(validation).some((key) => !allowed.has(key)))
    validationConfigInvalid(field.key, `unsupported rule for ${field.type}.`);

  const result: ValidatedFieldValidation = {};
  if (stringValidationTypes.has(field.type)) {
    for (const key of ['minLength', 'maxLength'] as const) {
      const value = validation[key];
      if (value === undefined) continue;
      if (!Number.isSafeInteger(value) || (value as number) < 0)
        validationConfigInvalid(
          field.key,
          `${key} must be a non-negative integer.`,
        );
      result[key] = value as number;
    }
    if (
      result.minLength !== undefined &&
      result.maxLength !== undefined &&
      result.minLength > result.maxLength
    )
      validationConfigInvalid(
        field.key,
        'minLength must not exceed maxLength.',
      );
    const pattern = validation.pattern;
    if (pattern !== undefined) {
      if (typeof pattern !== 'string')
        validationConfigInvalid(field.key, 'pattern must be a string.');
      result.pattern = compiledPattern(field.key, pattern as string);
    }
  }

  if (numericValidationTypes.has(field.type)) {
    for (const key of ['min', 'max'] as const) {
      const value = validation[key];
      if (value === undefined) continue;
      if (typeof value !== 'number' || !Number.isFinite(value))
        validationConfigInvalid(field.key, `${key} must be a finite number.`);
      result[key] = value as number;
    }
    if (
      result.min !== undefined &&
      result.max !== undefined &&
      result.min > result.max
    )
      validationConfigInvalid(field.key, 'min must not exceed max.');
  }

  if (
    field.type === DataFieldType.SELECT ||
    field.type === DataFieldType.MULTI_SELECT
  ) {
    if (validation.options !== undefined) {
      if (
        !Array.isArray(validation.options) ||
        validation.options.length > MAX_SELECT_OPTIONS ||
        validation.options.some(
          (option) =>
            typeof option !== 'string' ||
            option.length > MAX_SELECT_OPTION_LENGTH,
        )
      )
        validationConfigInvalid(
          field.key,
          `options must be an array of at most ${MAX_SELECT_OPTIONS} strings, each at most ${MAX_SELECT_OPTION_LENGTH} characters.`,
        );
      const options = validation.options as string[];
      if (new Set(options).size !== options.length)
        validationConfigInvalid(
          field.key,
          'options must not contain duplicates.',
        );
      result.options = new Set(options);
    }
  }
  return result;
};

/** Validates rules independently of record data, including empty models. */
export const assertFieldValidationConfig = (
  field: ValidationFieldDefinition,
) => {
  validationConfig(field);
};

/**
 * The one canonical value codec used by live writes and schema migrations.
 * Keeping normalization, index materialization and unique hashing here avoids
 * a migration accepting data that the runtime would later reject.
 */
@Injectable()
export class RecordValueService {
  assertValidationConfig(field: ValidationFieldDefinition) {
    assertFieldValidationConfig(field);
  }

  normalize(
    data: Record<string, unknown>,
    fields: readonly RecordFieldDefinition[],
    partial = false,
  ) {
    const userFields = fields.filter(({ isSystem }) => !isSystem);
    userFields.forEach((field) => this.assertValidationConfig(field));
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
      normalized[field.key] = this.normalizeValue(field, value);
    }
    return normalized;
  }

  normalizeValue(field: RecordFieldDefinition, value: unknown) {
    return this.value(field, value);
  }

  project(
    data: Prisma.JsonValue,
    fields: readonly Pick<RecordFieldDefinition, 'key' | 'isSystem'>[],
  ) {
    const source = this.object(data);
    return Object.fromEntries(
      fields
        .filter(({ isSystem }) => !isSystem)
        .filter(({ key }) => Object.prototype.hasOwnProperty.call(source, key))
        .map(({ key }) => [key, source[key]]),
    ) as Record<string, Prisma.JsonValue>;
  }

  indexValue(field: RecordFieldDefinition, value: Prisma.JsonValue) {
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

  uniqueHash(
    field: Pick<RecordFieldDefinition, 'type'>,
    value: Prisma.JsonValue,
  ) {
    const canonical = this.canonicalString(
      // Compatibility: the existing registry canonicalized every top-level
      // array as a set. Keep that hash contract until a versioned full rebuild.
      Array.isArray(value) &&
        (field.type === DataFieldType.MULTI_SELECT ||
          field.type === DataFieldType.MULTIPLE_FILES)
        ? [...value].sort()
        : value,
    );
    return createHash('sha256').update(canonical).digest('hex');
  }

  canonicalString(value: unknown) {
    return JSON.stringify(this.canonical(value));
  }

  private value(
    field: RecordFieldDefinition,
    input: unknown,
  ): Prisma.JsonValue {
    const fail = () =>
      this.invalid(
        'RECORD_FIELD_TYPE_INVALID',
        `${field.key} is not a valid ${field.type} value.`,
      );
    const validation = validationConfig(field);
    const string = () => {
      if (typeof input !== 'string') return fail();
      if (
        validation.minLength !== undefined &&
        input.length < validation.minLength
      )
        fail();
      if (
        validation.maxLength !== undefined &&
        input.length > validation.maxLength
      )
        fail();
      if (validation.pattern && !validation.pattern.test(input)) fail();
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
        if (validation.min !== undefined && input < validation.min)
          return fail();
        if (validation.max !== undefined && input > validation.max)
          return fail();
        return input;
      case DataFieldType.DECIMAL:
      case DataFieldType.CURRENCY:
      case DataFieldType.PERCENT: {
        const number = typeof input === 'number' ? input : Number(input);
        if (!Number.isFinite(number)) return fail();
        if (validation.min !== undefined && number < validation.min)
          return fail();
        if (validation.max !== undefined && number > validation.max)
          return fail();
        return number;
      }
      case DataFieldType.BOOLEAN:
        if (typeof input !== 'boolean') return fail();
        return input;
      case DataFieldType.DATE:
        if (typeof input !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input))
          return fail();
        if (
          Number.isNaN(new Date(`${input}T00:00:00.000Z`).getTime()) ||
          new Date(`${input}T00:00:00.000Z`).toISOString().slice(0, 10) !==
            input
        )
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
        this.option(field, value, validation);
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
          values.forEach((value) => this.option(field, value, validation));
        return [...new Set(values)];
      }
      case DataFieldType.RELATION:
        this.invalid(
          'RELATION_FIELD_DIRECT_WRITE',
          `${field.key} must be written through relation inputs.`,
        );
    }
  }

  private option(
    field: RecordFieldDefinition,
    value: string,
    validation: ValidatedFieldValidation,
  ) {
    if (validation.options && !validation.options.has(value))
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

  private object(value: unknown): Record<string, Prisma.JsonValue> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, Prisma.JsonValue>)
      : {};
  }

  private canonical(value: unknown): unknown {
    if (Array.isArray(value)) return value.map((item) => this.canonical(item));
    if (value && typeof value === 'object')
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
          .sort(([left], [right]) => left.localeCompare(right, 'en-US'))
          .map(([key, item]) => [key, this.canonical(item)]),
      );
    return value;
  }

  private invalid(code: string, message: string): never {
    throw new BadRequestException({ code, message });
  }
}
