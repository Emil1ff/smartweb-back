import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  DataFieldType,
  DataRelationType,
  RelationDeleteBehavior,
} from '@prisma/client';
import {
  SchemaSqlExportScope,
  type SchemaSqlExportDialect,
} from '@/modules/data-schema/dto/schema-sql-export.dto';

const POSTGRES_IDENTIFIER_BYTES = 63;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type SqlExportWarning = {
  code: string;
  path: string;
  message: string;
};

export type SqlExportField = {
  id: string;
  key: string;
  label: string;
  type: DataFieldType;
  required: boolean;
  unique: boolean;
  indexed: boolean;
  isSystem: boolean;
  defaultValue: unknown;
  validation: unknown;
};

export type SqlExportModel = {
  id: string;
  key: string;
  name: string;
  fields: SqlExportField[];
};

export type SqlExportRelation = {
  id: string;
  name: string;
  sourceModelId: string;
  targetModelId: string;
  sourceKey: string;
  targetKey: string;
  type: DataRelationType;
  onDelete: RelationDeleteBehavior;
  required: boolean;
};

export type PostgresqlDdlInput = {
  application: {
    id: string;
    name: string;
    slug: string;
  };
  dialect: SchemaSqlExportDialect;
  scope: SchemaSqlExportScope;
  includeIndexes: boolean;
  models: SqlExportModel[];
  relations: SqlExportRelation[];
  warnings?: SqlExportWarning[];
};

export type PostgresqlDdlResult = {
  content: string;
  filename: string;
  checksum: string;
  warnings: SqlExportWarning[];
  prerequisites: string[];
};

export class SqlExportCompilationError extends Error {
  constructor(
    readonly code: string,
    readonly path: string,
    message: string,
  ) {
    super(message);
  }
}

@Injectable()
export class PostgresqlDdlRendererService {
  compile(input: PostgresqlDdlInput): PostgresqlDdlResult {
    const warnings = [
      ...(input.warnings ?? []),
      {
        code: 'NORMALIZED_DDL_NOT_INTERNAL_STORAGE',
        path: 'artifact',
        message:
          'This artifact represents a normalized external PostgreSQL schema. SmartWeb stores dynamic records in scoped JSONB and relation-edge tables.',
      },
    ];
    const schemaName = this.schemaName(input.application);
    const modelMap = new Map(input.models.map((model) => [model.id, model]));
    this.assertUniqueIdentifiers(input.models, schemaName);
    for (const relation of input.relations)
      this.validateRelation(relation, modelMap);
    this.assertUniqueRelationColumns(input.relations, modelMap);

    const lines = [
      '-- SmartWeb normalized PostgreSQL DDL export',
      `-- Application: ${this.comment(input.application.name)} (${this.comment(input.application.id)})`,
      '-- Do not execute this artifact against the SmartWeb platform database.',
      '-- Target: an external PostgreSQL database.',
      '',
      'BEGIN;',
      '',
    ];

    if (input.scope === SchemaSqlExportScope.FULL_SCHEMA) {
      lines.push(`CREATE SCHEMA IF NOT EXISTS ${this.quote(schemaName)};`, '');
      for (const model of input.models) {
        lines.push(
          ...this.createModel(
            schemaName,
            model,
            input.relations,
            input.includeIndexes,
            warnings,
          ),
        );
      }
    } else {
      lines.push(
        `-- Prerequisite tables must already exist in schema ${this.quote(schemaName)}.`,
        '',
      );
    }

    for (const relation of input.relations)
      lines.push(
        ...this.createRelation(
          schemaName,
          relation,
          modelMap,
          input.includeIndexes,
          warnings,
        ),
      );

    lines.push('COMMIT;', '');
    const content = lines.join('\n');
    const relation = input.relations[0];
    const filename =
      input.scope === SchemaSqlExportScope.RELATION && relation
        ? this.filename(
            `${input.application.slug}-${modelMap.get(relation.sourceModelId)?.key ?? 'source'}-${modelMap.get(relation.targetModelId)?.key ?? 'target'}-relation.sql`,
          )
        : this.filename(`${input.application.slug}-schema.sql`);
    const prerequisites =
      input.scope === SchemaSqlExportScope.RELATION && relation
        ? [
            this.qualified(
              schemaName,
              this.requiredModel(modelMap, relation.sourceModelId).key,
            ),
            this.qualified(
              schemaName,
              this.requiredModel(modelMap, relation.targetModelId).key,
            ),
          ]
        : [];

    return {
      content,
      filename,
      checksum: createHash('sha256').update(content).digest('hex'),
      warnings,
      prerequisites,
    };
  }

  private createModel(
    schemaName: string,
    model: SqlExportModel,
    relations: SqlExportRelation[],
    includeIndexes: boolean,
    warnings: SqlExportWarning[],
  ) {
    const table = this.qualified(schemaName, model.key);
    const columns: string[] = [];
    const constraints: string[] = [];
    const indexes: string[] = [];
    const activeFields = model.fields.filter((field) => {
      if (field.type !== DataFieldType.RELATION) return true;
      warnings.push({
        code: 'RELATION_FIELD_SKIPPED',
        path: `models.${model.id}.fields.${field.id}`,
        message:
          'RELATION fields are virtual and are emitted from DataRelation metadata instead of scalar columns.',
      });
      return false;
    });
    if (!activeFields.some(({ key }) => key === 'id'))
      throw new SqlExportCompilationError(
        'SQL_EXPORT_PRIMARY_KEY_MISSING',
        `models.${model.id}`,
        `Model ${model.key} does not contain the platform-managed id field.`,
      );

    for (const field of activeFields) {
      const path = `models.${model.id}.fields.${field.id}`;
      const column = this.quote(this.identifier(field.key));
      const relationColumn = relations.find(
        (relation) =>
          relation.type !== DataRelationType.MANY_TO_MANY &&
          relation.targetModelId === model.id &&
          this.identifier(relation.targetKey) === this.identifier(field.key),
      );
      const type = relationColumn ? 'UUID' : this.fieldType(field);
      const parts = [column, type];
      const defaultSql = relationColumn
        ? null
        : this.defaultSql(field, path, warnings);
      if (defaultSql) parts.push(`DEFAULT ${defaultSql}`);
      if (field.required || relationColumn?.required) parts.push('NOT NULL');
      if (field.key === 'id') parts.push('PRIMARY KEY');
      columns.push(`  ${parts.join(' ')}`);

      if (relationColumn) {
        warnings.push({
          code: 'SCALAR_FIELD_NORMALIZED_AS_RELATION_FK',
          path,
          message: `${model.key}.${field.key} is emitted as UUID because it is the target key of relation ${relationColumn.name}.`,
        });
      } else if (field.unique && field.key !== 'id') {
        const name = this.constraintName('uq', model.key, field.key, field.id);
        constraints.push(`  CONSTRAINT ${this.quote(name)} UNIQUE (${column})`);
      }
      if (!relationColumn)
        constraints.push(
          ...this.validationChecks(model, field, column, path, warnings),
        );
      if (
        includeIndexes &&
        !relationColumn &&
        field.indexed &&
        !field.unique &&
        field.key !== 'id'
      )
        indexes.push(
          `CREATE INDEX ${this.quote(
            this.constraintName('idx', model.key, field.key, field.id),
          )} ON ${table} (${column});`,
        );
    }

    const definitions = [...columns, ...constraints];
    const result = [
      `-- Model: ${this.comment(model.name)} (${this.comment(model.key)})`,
      `CREATE TABLE ${table} (`,
      definitions.join(',\n'),
      ');',
    ];
    if (indexes.length) result.push('', ...indexes);
    result.push('');
    return result;
  }

  private createRelation(
    schemaName: string,
    relation: SqlExportRelation,
    models: Map<string, SqlExportModel>,
    includeIndexes: boolean,
    warnings: SqlExportWarning[],
  ) {
    const source = this.requiredModel(models, relation.sourceModelId);
    const target = this.requiredModel(models, relation.targetModelId);
    const path = `relations.${relation.id}`;
    const header = [
      `-- Relation: ${this.comment(relation.name)} (${relation.type})`,
      `-- Virtual keys: ${this.comment(source.key)}.${this.comment(relation.sourceKey)} -> ${this.comment(target.key)}.${this.comment(relation.targetKey)}`,
    ];

    if (
      relation.required &&
      relation.onDelete === RelationDeleteBehavior.SET_NULL
    )
      throw new SqlExportCompilationError(
        'SQL_EXPORT_REQUIRED_SET_NULL_CONFLICT',
        path,
        'A required relation cannot use SET_NULL in normalized PostgreSQL DDL.',
      );

    if (relation.type === DataRelationType.MANY_TO_MANY)
      return [
        ...header,
        ...this.createManyToMany(
          schemaName,
          relation,
          source,
          target,
          includeIndexes,
          warnings,
          path,
        ),
      ];

    const targetTable = this.qualified(schemaName, target.key);
    const targetColumnName = this.identifier(relation.targetKey);
    const targetColumn = this.quote(targetColumnName);
    const sourceTable = this.qualified(schemaName, source.key);
    const fkName = this.constraintName(
      'fk',
      target.key,
      relation.targetKey,
      relation.id,
    );
    const existingTargetField = target.fields.find(
      (field) =>
        field.type !== DataFieldType.RELATION &&
        this.identifier(field.key) === targetColumnName,
    );
    const statements = [...header];
    if (existingTargetField) {
      statements.push(
        `-- Reuses existing normalized foreign-key column ${this.comment(target.key)}.${this.comment(relation.targetKey)}.`,
        '',
      );
    } else {
      statements.push(
        `ALTER TABLE ${targetTable}`,
        `  ADD COLUMN ${targetColumn} UUID${relation.required ? ' NOT NULL' : ''};`,
        '',
      );
    }
    statements.push(
      `ALTER TABLE ${targetTable}`,
      `  ADD CONSTRAINT ${this.quote(fkName)}`,
      `  FOREIGN KEY (${targetColumn})`,
      `  REFERENCES ${sourceTable} (${this.quote('id')})`,
      `  ON DELETE ${this.deleteSql(relation.onDelete)};`,
    );

    if (relation.type === DataRelationType.ONE_TO_ONE) {
      const uniqueName = this.constraintName(
        'uq',
        target.key,
        relation.targetKey,
        relation.id,
      );
      statements.push(
        '',
        `ALTER TABLE ${targetTable}`,
        `  ADD CONSTRAINT ${this.quote(uniqueName)} UNIQUE (${targetColumn});`,
      );
    } else if (includeIndexes) {
      statements.push(
        '',
        `CREATE INDEX ${this.quote(
          this.constraintName(
            'idx',
            target.key,
            relation.targetKey,
            relation.id,
          ),
        )} ON ${targetTable} (${targetColumn});`,
      );
    }
    statements.push(
      '',
      '-- Example relation query: dependent records joined to their parent record',
      `-- SELECT ${this.quote('source_record')}.*, ${this.quote('target_record')}.*`,
      `-- FROM ${sourceTable} AS ${this.quote('source_record')}`,
      `-- JOIN ${targetTable} AS ${this.quote('target_record')}`,
      `--   ON ${this.quote('target_record')}.${targetColumn} = ${this.quote(
        'source_record',
      )}.${this.quote('id')};`,
      '',
    );
    return statements;
  }

  private createManyToMany(
    schemaName: string,
    relation: SqlExportRelation,
    source: SqlExportModel,
    target: SqlExportModel,
    includeIndexes: boolean,
    warnings: SqlExportWarning[],
    path: string,
  ) {
    const junctionName = this.identifier(
      `${source.key}_${target.key}_${relation.id.replaceAll('-', '').slice(0, 8)}`,
    );
    const junction = this.qualified(schemaName, junctionName);
    const sourceColumnName = this.identifier(`${source.key}_id`);
    const targetColumnName = this.identifier(`${target.key}_id`);
    if (sourceColumnName === targetColumnName)
      throw new SqlExportCompilationError(
        'SQL_EXPORT_IDENTIFIER_COLLISION',
        path,
        'Many-to-many foreign-key identifiers collide after PostgreSQL normalization.',
      );
    const sourceColumn = this.quote(sourceColumnName);
    const targetColumn = this.quote(targetColumnName);
    const sourceTable = this.qualified(schemaName, source.key);
    const targetTable = this.qualified(schemaName, target.key);
    const edgeDelete =
      relation.onDelete === RelationDeleteBehavior.RESTRICT
        ? 'RESTRICT'
        : 'CASCADE';

    warnings.push({
      code: 'MANY_TO_MANY_DELETE_SEMANTICS_NORMALIZED',
      path,
      message:
        'Many-to-many export applies delete behavior to junction rows. It does not generate destructive triggers that delete peer records.',
    });
    if (relation.required)
      warnings.push({
        code: 'MANY_TO_MANY_REQUIRED_NOT_ENFORCED',
        path,
        message:
          'Plain PostgreSQL foreign keys cannot ensure that every entity has at least one junction row.',
      });

    const result = [
      `CREATE TABLE ${junction} (`,
      `  ${sourceColumn} UUID NOT NULL,`,
      `  ${targetColumn} UUID NOT NULL,`,
      `  CONSTRAINT ${this.quote(
        this.constraintName('pk', junctionName, relation.id),
      )} PRIMARY KEY (${sourceColumn}, ${targetColumn}),`,
      `  CONSTRAINT ${this.quote(
        this.constraintName('fk', junctionName, source.key, relation.id),
      )} FOREIGN KEY (${sourceColumn}) REFERENCES ${sourceTable} (${this.quote(
        'id',
      )}) ON DELETE ${edgeDelete},`,
      `  CONSTRAINT ${this.quote(
        this.constraintName('fk', junctionName, target.key, relation.id),
      )} FOREIGN KEY (${targetColumn}) REFERENCES ${targetTable} (${this.quote(
        'id',
      )}) ON DELETE ${edgeDelete}`,
      ');',
    ];
    if (includeIndexes)
      result.push(
        '',
        `CREATE INDEX ${this.quote(
          this.constraintName(
            'idx',
            junctionName,
            targetColumnName,
            relation.id,
          ),
        )} ON ${junction} (${targetColumn});`,
      );
    result.push(
      '',
      '-- Example relation query: records joined through the junction table',
      `-- SELECT ${this.quote('source_record')}.*, ${this.quote('target_record')}.*`,
      `-- FROM ${sourceTable} AS ${this.quote('source_record')}`,
      `-- JOIN ${junction} AS ${this.quote('relation_edge')}`,
      `--   ON ${this.quote('relation_edge')}.${sourceColumn} = ${this.quote(
        'source_record',
      )}.${this.quote('id')}`,
      `-- JOIN ${targetTable} AS ${this.quote('target_record')}`,
      `--   ON ${this.quote('target_record')}.${this.quote('id')} = ${this.quote(
        'relation_edge',
      )}.${targetColumn};`,
      '',
    );
    return result;
  }

  private validationChecks(
    model: SqlExportModel,
    field: SqlExportField,
    column: string,
    path: string,
    warnings: SqlExportWarning[],
  ) {
    const validation = this.object(field.validation);
    const expressions: string[] = [];
    const numeric = (
      [
        DataFieldType.INTEGER,
        DataFieldType.DECIMAL,
        DataFieldType.CURRENCY,
        DataFieldType.PERCENT,
      ] as DataFieldType[]
    ).includes(field.type);
    if (numeric) {
      if (this.finite(validation.min))
        expressions.push(`${column} >= ${String(validation.min)}`);
      if (this.finite(validation.max))
        expressions.push(`${column} <= ${String(validation.max)}`);
    }
    const textLike = (
      [
        DataFieldType.TEXT,
        DataFieldType.LONG_TEXT,
        DataFieldType.RICH_TEXT,
        DataFieldType.EMAIL,
        DataFieldType.PHONE,
        DataFieldType.URL,
        DataFieldType.SELECT,
      ] as DataFieldType[]
    ).includes(field.type);
    if (
      textLike &&
      typeof validation.minLength === 'number' &&
      validation.minLength >= 0
    )
      expressions.push(
        `char_length(${column}) >= ${Math.floor(validation.minLength)}`,
      );
    if (
      textLike &&
      typeof validation.maxLength === 'number' &&
      validation.maxLength >= 0
    )
      expressions.push(
        `char_length(${column}) <= ${Math.floor(validation.maxLength)}`,
      );
    const options = Array.isArray(validation.options)
      ? validation.options.filter(
          (option): option is string => typeof option === 'string',
        )
      : [];
    if (options.length && field.type === DataFieldType.SELECT)
      expressions.push(
        `${column} IN (${options.map((option) => this.literal(option)).join(', ')})`,
      );
    if (options.length && field.type === DataFieldType.MULTI_SELECT)
      expressions.push(
        `${column} <@ ARRAY[${options
          .map((option) => this.literal(option))
          .join(', ')}]::TEXT[]`,
      );
    if (typeof validation.pattern === 'string')
      warnings.push({
        // Kept as a legacy response code for existing export clients. Runtime
        // patterns now use the RE2 dialect, never native JavaScript RegExp.
        code: 'JAVASCRIPT_PATTERN_NOT_EXPORTED',
        path,
        message:
          'RE2 pattern validation was not converted because PostgreSQL uses a different regex dialect.',
      });
    return expressions.map((expression, index) => {
      const name = this.constraintName(
        'chk',
        model.key,
        field.key,
        `${field.id}_${index}`,
      );
      return `  CONSTRAINT ${this.quote(name)} CHECK (${expression})`;
    });
  }

  private defaultSql(
    field: SqlExportField,
    path: string,
    warnings: SqlExportWarning[],
  ) {
    if (field.defaultValue !== null && field.defaultValue !== undefined) {
      const rendered = this.typedDefault(field.type, field.defaultValue);
      if (rendered !== null) return rendered;
      warnings.push({
        code: 'FIELD_DEFAULT_NOT_EXPORTED',
        path,
        message: `The default value for ${field.key} is incompatible with ${field.type} and was omitted.`,
      });
      return null;
    }
    if (!field.isSystem) return null;
    if (field.key === 'id') return 'gen_random_uuid()';
    if (field.key === 'created_at' || field.key === 'updated_at')
      return 'CURRENT_TIMESTAMP';
    if (field.key === 'version') return '1';
    return null;
  }

  private typedDefault(type: DataFieldType, value: unknown): string | null {
    switch (type) {
      case DataFieldType.TEXT:
      case DataFieldType.LONG_TEXT:
      case DataFieldType.RICH_TEXT:
      case DataFieldType.EMAIL:
      case DataFieldType.PHONE:
      case DataFieldType.URL:
      case DataFieldType.SELECT:
        return typeof value === 'string' ? this.literal(value) : null;
      case DataFieldType.INTEGER:
        return typeof value === 'number' && Number.isSafeInteger(value)
          ? String(value)
          : null;
      case DataFieldType.DECIMAL:
      case DataFieldType.CURRENCY:
      case DataFieldType.PERCENT:
        return this.finite(value) ? String(value) : null;
      case DataFieldType.BOOLEAN:
        return typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : null;
      case DataFieldType.DATE:
        return typeof value === 'string' &&
          /^\d{4}-\d{2}-\d{2}$/.test(value) &&
          !Number.isNaN(new Date(`${value}T00:00:00.000Z`).getTime())
          ? `${this.literal(value)}::DATE`
          : null;
      case DataFieldType.DATETIME:
        return typeof value === 'string' &&
          !Number.isNaN(new Date(value).getTime())
          ? `${this.literal(new Date(value).toISOString())}::TIMESTAMPTZ`
          : null;
      case DataFieldType.TIME:
        return typeof value === 'string' &&
          /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value)
          ? `${this.literal(value)}::TIME`
          : null;
      case DataFieldType.MULTI_SELECT:
        return this.stringArray(value, 'TEXT');
      case DataFieldType.IMAGE:
      case DataFieldType.FILE:
        return typeof value === 'string' && UUID_PATTERN.test(value)
          ? `${this.literal(value)}::UUID`
          : null;
      case DataFieldType.MULTIPLE_FILES:
        return this.uuidArray(value);
      case DataFieldType.RELATION:
        return null;
    }
  }

  private fieldType(field: SqlExportField) {
    if (field.key === 'id') return 'UUID';
    if (
      ['created_by', 'updated_by', 'owner_id', 'assigned_to'].includes(
        field.key,
      )
    )
      return 'UUID';
    if (field.key === 'created_at' || field.key === 'updated_at')
      return 'TIMESTAMPTZ';
    if (field.key === 'version') return 'INTEGER';
    switch (field.type) {
      case DataFieldType.TEXT:
      case DataFieldType.LONG_TEXT:
      case DataFieldType.RICH_TEXT:
      case DataFieldType.EMAIL:
      case DataFieldType.PHONE:
      case DataFieldType.URL:
      case DataFieldType.SELECT:
        return 'TEXT';
      case DataFieldType.INTEGER:
        return 'BIGINT';
      case DataFieldType.DECIMAL:
      case DataFieldType.CURRENCY:
      case DataFieldType.PERCENT:
        return 'NUMERIC(65,20)';
      case DataFieldType.BOOLEAN:
        return 'BOOLEAN';
      case DataFieldType.DATE:
        return 'DATE';
      case DataFieldType.DATETIME:
        return 'TIMESTAMPTZ';
      case DataFieldType.TIME:
        return 'TIME';
      case DataFieldType.MULTI_SELECT:
        return 'TEXT[]';
      case DataFieldType.IMAGE:
      case DataFieldType.FILE:
        return 'UUID';
      case DataFieldType.MULTIPLE_FILES:
        return 'UUID[]';
      case DataFieldType.RELATION:
        return 'UUID';
    }
  }

  private validateRelation(
    relation: SqlExportRelation,
    models: Map<string, SqlExportModel>,
  ) {
    const source = this.requiredModel(models, relation.sourceModelId);
    const target = this.requiredModel(models, relation.targetModelId);
    if (source.id === target.id)
      throw new SqlExportCompilationError(
        'SQL_EXPORT_SELF_RELATION_UNSUPPORTED',
        `relations.${relation.id}`,
        'Self-relations are not supported by the current export contract.',
      );
  }

  private assertUniqueRelationColumns(
    relations: SqlExportRelation[],
    models: Map<string, SqlExportModel>,
  ) {
    const columns = new Map<string, SqlExportRelation>();
    for (const relation of relations) {
      if (relation.type === DataRelationType.MANY_TO_MANY) continue;
      const target = this.requiredModel(models, relation.targetModelId);
      const key = `${target.id}:${this.identifier(relation.targetKey)}`;
      const previous = columns.get(key);
      if (previous)
        throw new SqlExportCompilationError(
          'SQL_EXPORT_RELATION_COLUMN_COLLISION',
          `relations.${relation.id}`,
          `${previous.name} and ${relation.name} use the same normalized foreign-key column ${target.key}.${relation.targetKey}.`,
        );
      columns.set(key, relation);
    }
  }

  private assertUniqueIdentifiers(
    models: SqlExportModel[],
    schemaName: string,
  ) {
    const tableNames = new Map<string, string>();
    for (const model of models) {
      const table = this.identifier(model.key);
      const previous = tableNames.get(table);
      if (previous)
        throw new SqlExportCompilationError(
          'SQL_EXPORT_IDENTIFIER_COLLISION',
          `models.${model.id}`,
          `${previous} and ${model.key} map to the same PostgreSQL table identifier in ${schemaName}.`,
        );
      tableNames.set(table, model.key);
      const columns = new Map<string, string>();
      for (const field of model.fields) {
        if (field.type === DataFieldType.RELATION) continue;
        const column = this.identifier(field.key);
        const previousField = columns.get(column);
        if (previousField)
          throw new SqlExportCompilationError(
            'SQL_EXPORT_IDENTIFIER_COLLISION',
            `models.${model.id}.fields.${field.id}`,
            `${previousField} and ${field.key} map to the same PostgreSQL column identifier.`,
          );
        columns.set(column, field.key);
      }
    }
  }

  private requiredModel(models: Map<string, SqlExportModel>, modelId: string) {
    const model = models.get(modelId);
    if (!model)
      throw new SqlExportCompilationError(
        'SQL_EXPORT_RELATION_MODEL_MISSING',
        `models.${modelId}`,
        'A relation references a model that is unavailable for export.',
      );
    return model;
  }

  private schemaName(application: PostgresqlDdlInput['application']) {
    const slug =
      application.slug
        .normalize('NFKD')
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'application';
    return this.identifier(
      `smartweb_${slug}_${application.id.replaceAll('-', '').slice(0, 8)}`,
    );
  }

  private constraintName(...parts: string[]) {
    return this.identifier(parts.filter(Boolean).join('_').toLowerCase());
  }

  private identifier(raw: string) {
    if (Buffer.byteLength(raw, 'utf8') <= POSTGRES_IDENTIFIER_BYTES) return raw;
    const hash = createHash('sha256').update(raw).digest('hex').slice(0, 10);
    const maxPrefixBytes = POSTGRES_IDENTIFIER_BYTES - hash.length - 1;
    let prefix = '';
    for (const character of raw) {
      if (Buffer.byteLength(`${prefix}${character}`, 'utf8') > maxPrefixBytes)
        break;
      prefix += character;
    }
    return `${prefix}_${hash}`;
  }

  private qualified(schemaName: string, tableName: string) {
    return `${this.quote(schemaName)}.${this.quote(this.identifier(tableName))}`;
  }

  private quote(identifier: string) {
    return `"${identifier.replaceAll('"', '""')}"`;
  }

  private literal(value: string) {
    return `'${value.replaceAll('\u0000', '').replaceAll("'", "''")}'`;
  }

  private comment(value: string) {
    return value
      .replace(/[\r\n]+/g, ' ')
      .replaceAll('\u0000', '')
      .trim();
  }

  private deleteSql(value: RelationDeleteBehavior) {
    if (value === RelationDeleteBehavior.SET_NULL) return 'SET NULL';
    return value;
  }

  private filename(value: string) {
    const safe = value
      .normalize('NFKD')
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '');
    return safe || 'smartweb-schema.sql';
  }

  private object(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private finite(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value);
  }

  private stringArray(value: unknown, cast: string) {
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string'))
      return null;
    return `ARRAY[${value
      .map((item) => this.literal(item as string))
      .join(', ')}]::${cast}[]`;
  }

  private uuidArray(value: unknown) {
    if (
      !Array.isArray(value) ||
      value.some((item) => typeof item !== 'string' || !UUID_PATTERN.test(item))
    )
      return null;
    return `ARRAY[${value
      .map((item) => this.literal(item as string))
      .join(', ')}]::UUID[]`;
  }
}
