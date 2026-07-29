import {
  DataFieldType,
  DataRelationType,
  RelationDeleteBehavior,
} from '@prisma/client';
import {
  SchemaSqlExportDialect,
  SchemaSqlExportScope,
} from '@/modules/data-schema/dto/schema-sql-export.dto';
import {
  PostgresqlDdlRendererService,
  SqlExportCompilationError,
  type PostgresqlDdlInput,
  type SqlExportField,
  type SqlExportModel,
  type SqlExportRelation,
} from '@/modules/data-schema/services/postgresql-ddl-renderer.service';

const id = (suffix: string) =>
  `00000000-0000-4000-8000-${suffix.padStart(12, '0')}`;

function field(
  key: string,
  type: DataFieldType,
  overrides: Partial<SqlExportField> = {},
): SqlExportField {
  return {
    id: id(String(key.length + Object.keys(overrides).length)),
    key,
    label: key,
    type,
    required: false,
    unique: false,
    indexed: false,
    isSystem: false,
    defaultValue: null,
    validation: null,
    ...overrides,
  };
}

function model(
  key: string,
  suffix: string,
  fields: SqlExportField[] = [],
): SqlExportModel {
  return {
    id: id(suffix),
    key,
    name: key,
    fields: [
      field('id', DataFieldType.TEXT, {
        id: id(`${suffix}1`),
        required: true,
        unique: true,
        indexed: true,
        isSystem: true,
      }),
      ...fields,
    ],
  };
}

function relation(
  source: SqlExportModel,
  target: SqlExportModel,
  overrides: Partial<SqlExportRelation> = {},
): SqlExportRelation {
  return {
    id: id('900'),
    name: `${source.key} ${target.key}`,
    sourceModelId: source.id,
    targetModelId: target.id,
    sourceKey: `${target.key}_list`,
    targetKey: `${source.key}_id`,
    type: DataRelationType.ONE_TO_MANY,
    onDelete: RelationDeleteBehavior.RESTRICT,
    required: false,
    ...overrides,
  };
}

function input(
  models: SqlExportModel[],
  relations: SqlExportRelation[] = [],
  overrides: Partial<PostgresqlDdlInput> = {},
): PostgresqlDdlInput {
  return {
    application: {
      id: id('777'),
      name: 'Smart Hospital',
      slug: 'smart-hospital',
    },
    dialect: SchemaSqlExportDialect.POSTGRESQL,
    scope: SchemaSqlExportScope.FULL_SCHEMA,
    includeIndexes: true,
    models,
    relations,
    ...overrides,
  };
}

describe('PostgresqlDdlRendererService', () => {
  const renderer = new PostgresqlDdlRendererService();

  it('renders deterministic full-schema fields, defaults, checks and indexes', () => {
    const order = model('order', '101', [
      field('title', DataFieldType.TEXT, {
        id: id('111'),
        required: true,
        unique: true,
        defaultValue: "Doctor's order",
        validation: { minLength: 3, maxLength: 120, pattern: '^safe$' },
      }),
      field('amount', DataFieldType.CURRENCY, {
        id: id('112'),
        indexed: true,
        defaultValue: 25.5,
        validation: { min: 0, max: 10_000 },
      }),
      field('status', DataFieldType.SELECT, {
        id: id('113'),
        validation: { options: ['OPEN', "DOCTOR'S_REVIEW"] },
      }),
      field('tags', DataFieldType.MULTI_SELECT, {
        id: id('114'),
        defaultValue: ['urgent'],
        validation: { options: ['urgent', 'routine'] },
      }),
    ]);

    const first = renderer.compile(input([order]));
    const second = renderer.compile(input([order]));

    expect(first.content).toBe(second.content);
    expect(first.checksum).toBe(second.checksum);
    expect(first.content).toContain('CREATE TABLE');
    expect(first.content).toContain('."order" (');
    expect(first.content).toContain(
      '"id" UUID DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY',
    );
    expect(first.content).toContain("DEFAULT 'Doctor''s order' NOT NULL");
    expect(first.content).toContain('"amount" NUMERIC(65,20) DEFAULT 25.5');
    expect(first.content).toContain('CHECK ("amount" >= 0)');
    expect(first.content).toContain('CHECK ("amount" <= 10000)');
    expect(first.content).toContain(`"status" IN ('OPEN', 'DOCTOR''S_REVIEW')`);
    expect(first.content).toContain(
      `"tags" <@ ARRAY['urgent', 'routine']::TEXT[]`,
    );
    expect(first.content).toContain('CREATE INDEX');
    expect(first.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'JAVASCRIPT_PATTERN_NOT_EXPORTED',
        }),
        expect.objectContaining({
          code: 'NORMALIZED_DDL_NOT_INTERNAL_STORAGE',
        }),
      ]),
    );
  });

  it('renders a one-to-many FK and a commented SELECT/JOIN example', () => {
    const hospital = model('hospital', '201');
    const doctor = model('doctor', '202');
    const link = relation(hospital, doctor, {
      targetKey: 'hospital_id',
      required: true,
      onDelete: RelationDeleteBehavior.CASCADE,
    });

    const artifact = renderer.compile(
      input([hospital, doctor], [link], {
        scope: SchemaSqlExportScope.RELATION,
      }),
    );

    expect(artifact.content).toContain(
      'ADD COLUMN "hospital_id" UUID NOT NULL',
    );
    expect(artifact.content).toContain('FOREIGN KEY ("hospital_id")');
    expect(artifact.content).toContain('ON DELETE CASCADE');
    expect(artifact.content).toContain(
      '-- Example relation query: dependent records joined to their parent record',
    );
    expect(artifact.content).toContain(
      '-- SELECT "source_record".*, "target_record".*',
    );
    expect(artifact.content).toContain(
      '--   ON "target_record"."hospital_id" = "source_record"."id";',
    );
    expect(artifact.prerequisites).toHaveLength(2);
  });

  it('reuses an existing scalar relation key as a normalized UUID FK', () => {
    const mtk = model('mtk', '211');
    const complex = model('complex', '212', [
      field('mtk_id', DataFieldType.TEXT, {
        id: id('213'),
        indexed: true,
        validation: { minLength: 2 },
      }),
    ]);
    const link = relation(mtk, complex, {
      targetKey: 'mtk_id',
      required: true,
    });

    const artifact = renderer.compile(input([mtk, complex], [link]));

    expect(artifact.content).toContain('"mtk_id" UUID NOT NULL');
    expect(artifact.content).not.toContain('ADD COLUMN "mtk_id"');
    expect(artifact.content).toContain(
      '-- Reuses existing normalized foreign-key column complex.mtk_id.',
    );
    expect(artifact.content).toContain('FOREIGN KEY ("mtk_id")');
    expect(artifact.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'SCALAR_FIELD_NORMALIZED_AS_RELATION_FK',
        }),
      ]),
    );
  });

  it('adds a unique FK for one-to-one and rejects required SET_NULL', () => {
    const user = model('user', '301');
    const profile = model('profile', '302');
    const oneToOne = relation(user, profile, {
      type: DataRelationType.ONE_TO_ONE,
      targetKey: 'user_id',
    });
    const artifact = renderer.compile(input([user, profile], [oneToOne]));
    expect(artifact.content).toContain('UNIQUE ("user_id")');

    const invalid = relation(user, profile, {
      required: true,
      onDelete: RelationDeleteBehavior.SET_NULL,
    });
    try {
      renderer.compile(input([user, profile], [invalid]));
      throw new Error('Expected normalized DDL compilation to fail.');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(SqlExportCompilationError);
      if (!(error instanceof SqlExportCompilationError)) throw error;
      expect(error.code).toBe('SQL_EXPORT_REQUIRED_SET_NULL_CONFLICT');
    }
  });

  it('renders a many-to-many junction and its JOIN query with semantic warnings', () => {
    const doctor = model('doctor', '401');
    const patient = model('patient', '402');
    const many = relation(doctor, patient, {
      type: DataRelationType.MANY_TO_MANY,
      required: true,
      onDelete: RelationDeleteBehavior.CASCADE,
    });
    const artifact = renderer.compile(input([doctor, patient], [many]));

    expect(artifact.content).toContain(
      'PRIMARY KEY ("doctor_id", "patient_id")',
    );
    expect(artifact.content).toContain(
      '-- Example relation query: records joined through the junction table',
    );
    expect(artifact.content).toContain('-- JOIN');
    expect(artifact.content).toContain('"relation_edge"."doctor_id"');
    expect(artifact.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'MANY_TO_MANY_DELETE_SEMANTICS_NORMALIZED',
        }),
        expect.objectContaining({
          code: 'MANY_TO_MANY_REQUIRED_NOT_ENFORCED',
        }),
      ]),
    );
  });

  it('keeps every emitted PostgreSQL identifier within 63 bytes', () => {
    const longKey = `model_${'a'.repeat(74)}`;
    const longField = `field_${'b'.repeat(74)}`;
    const longModel = model(longKey, '501', [
      field(longField, DataFieldType.TEXT, {
        id: id('511'),
        indexed: true,
      }),
    ]);
    const artifact = renderer.compile(input([longModel]));
    const identifiers = [...artifact.content.matchAll(/"([^"]+)"/g)].map(
      (match) => match[1],
    );
    expect(identifiers.length).toBeGreaterThan(0);
    expect(
      identifiers.every(
        (identifier) => Buffer.byteLength(identifier, 'utf8') <= 63,
      ),
    ).toBe(true);
    expect(artifact.content).toContain('_');
  });

  it('omits optional indexes when includeIndexes is false', () => {
    const item = model('item', '601', [
      field('search_key', DataFieldType.TEXT, {
        id: id('611'),
        indexed: true,
      }),
    ]);
    const artifact = renderer.compile(
      input([item], [], { includeIndexes: false }),
    );
    expect(artifact.content).not.toContain('CREATE INDEX');
  });
});
