import { createHash } from 'node:crypto';
import { DataFieldType } from '@prisma/client';
import {
  RecordFieldDefinition,
  RecordValueService,
} from '@/modules/data-schema/services/record-value.service';

describe('RecordValueService canonical runtime semantics', () => {
  const service = new RecordValueService();
  const field = (type: DataFieldType): RecordFieldDefinition => ({
    id: `field-${type}`,
    key: 'value',
    type,
    required: false,
    unique: true,
    indexed: true,
    searchable: false,
    sortable: false,
    isSystem: false,
    defaultValue: null,
    validation: null,
  });

  it('preserves legacy MULTI_SELECT data order but hashes as a set', () => {
    const definition = field(DataFieldType.MULTI_SELECT);
    const left = service.normalizeValue(definition, ['beta', 'alpha', 'beta']);
    const right = service.normalizeValue(definition, ['alpha', 'beta']);

    expect(left).toEqual(['beta', 'alpha']);
    expect(service.uniqueHash(definition, left)).toBe(
      service.uniqueHash(definition, right),
    );
  });

  it('preserves MULTIPLE_FILES data order but keeps the legacy set hash', () => {
    const definition = field(DataFieldType.MULTIPLE_FILES);
    const left = service.normalizeValue(definition, ['first', 'second']);
    const right = service.normalizeValue(definition, ['second', 'first']);

    expect(left).toEqual(['first', 'second']);
    expect(service.uniqueHash(definition, left)).toBe(
      service.uniqueHash(definition, right),
    );
  });

  it('keeps the exact legacy UTF-16 array hash ordering', () => {
    const definition = field(DataFieldType.MULTI_SELECT);
    const value = ['alpha', 'Beta', 'äther'];
    const legacy = createHash('sha256')
      .update(JSON.stringify([...value].sort()))
      .digest('hex');

    expect(service.uniqueHash(definition, value)).toBe(legacy);
  });

  it('rejects calendar-overflow DATE values', () => {
    expect(() =>
      service.normalizeValue(field(DataFieldType.DATE), '2026-02-31'),
    ).toThrow();
    expect(
      service.normalizeValue(field(DataFieldType.DATE), '2026-02-28'),
    ).toBe('2026-02-28');
  });

  it('accepts a bounded anchored pattern and enforces it', () => {
    const definition = {
      ...field(DataFieldType.TEXT),
      validation: {
        minLength: 2,
        maxLength: 12,
        pattern: '^[a-z]+$',
      },
    };

    expect(service.normalizeValue(definition, 'safe')).toBe('safe');
    expect(() => service.normalizeValue(definition, 'NOT-SAFE')).toThrow();
  });

  it.each(['(a+)+$', '['])(
    'rejects unsafe or invalid patterns independently of record data: %s',
    (pattern) => {
      const definition = {
        ...field(DataFieldType.TEXT),
        required: false,
        validation: { pattern },
      };

      expect(() => service.assertValidationConfig(definition)).toThrow();
      expect(() => service.normalize({}, [definition], true)).toThrow();
    },
  );

  it('evaluates overlapping alternatives against long input without backtracking', () => {
    const definition = {
      ...field(DataFieldType.TEXT),
      validation: { pattern: '^(a|aa)+$' },
    };

    expect(() => service.assertValidationConfig(definition)).not.toThrow();
    expect(() =>
      service.normalizeValue(definition, `${'a'.repeat(50_000)}!`),
    ).toThrow();
  });

  it('rejects pattern syntax unsupported by the linear-time engine', () => {
    expect(() =>
      service.assertValidationConfig({
        ...field(DataFieldType.TEXT),
        validation: { pattern: '^(a)\\1$' },
      }),
    ).toThrow();
  });

  it('rejects unsupported rules and malformed ranges or options', () => {
    expect(() =>
      service.assertValidationConfig({
        ...field(DataFieldType.BOOLEAN),
        validation: { pattern: '^true$' },
      }),
    ).toThrow();
    expect(() =>
      service.assertValidationConfig({
        ...field(DataFieldType.TEXT),
        validation: { minLength: 4, maxLength: 3 },
      }),
    ).toThrow();
    expect(() =>
      service.assertValidationConfig({
        ...field(DataFieldType.SELECT),
        validation: { options: ['OPEN', 'OPEN'] },
      }),
    ).toThrow();
  });

  it('enforces INTEGER min and max rules', () => {
    const definition = {
      ...field(DataFieldType.INTEGER),
      validation: { min: 1, max: 3 },
    };

    expect(service.normalizeValue(definition, 2)).toBe(2);
    expect(() => service.normalizeValue(definition, 0)).toThrow();
    expect(() => service.normalizeValue(definition, 4)).toThrow();
  });

  it('canonicalizes object keys without reordering arrays', () => {
    expect(service.canonicalString({ b: 2, a: [2, 1] })).toBe(
      service.canonicalString({ a: [2, 1], b: 2 }),
    );
    expect(service.canonicalString({ a: [2, 1] })).not.toBe(
      service.canonicalString({ a: [1, 2] }),
    );
  });
});
