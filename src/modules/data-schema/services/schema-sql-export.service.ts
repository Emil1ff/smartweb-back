import {
  BadRequestException,
  ConflictException,
  Injectable,
  PayloadTooLargeException,
} from '@nestjs/common';
import { DataModelStatus } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  SchemaSqlExportDto,
  SchemaSqlExportScope,
} from '@/modules/data-schema/dto/schema-sql-export.dto';
import {
  PostgresqlDdlRendererService,
  SqlExportCompilationError,
  type SqlExportWarning,
} from '@/modules/data-schema/services/postgresql-ddl-renderer.service';
import { SchemaSupportService } from '@/modules/data-schema/services/schema-support.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';

const MAX_EXPORT_MODELS = 200;
const MAX_EXPORT_FIELDS = 5_000;
const MAX_EXPORT_BYTES = 1_048_576;

@Injectable()
export class SchemaSqlExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: SchemaSupportService,
    private readonly mutation: ApplicationMutationService,
    private readonly renderer: PostgresqlDdlRendererService,
  ) {}

  async export(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: SchemaSqlExportDto,
  ) {
    const { application } = await this.support.write(actor, applicationId);
    if (dto.scope === SchemaSqlExportScope.RELATION && !dto.relationId)
      throw new BadRequestException({
        code: 'SQL_EXPORT_RELATION_ID_REQUIRED',
        message: 'relationId is required for a relation-scoped SQL export.',
      });

    const snapshot = await this.prisma.application.findFirst({
      where: { id: applicationId, deletedAt: null },
      select: {
        id: true,
        name: true,
        slug: true,
        version: true,
        draft: { select: { revision: true } },
        models: {
          where: { deletedAt: null },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            key: true,
            name: true,
            status: true,
            fields: {
              where: { isDeprecated: false },
              orderBy: [{ order: 'asc' }, { id: 'asc' }],
              select: {
                id: true,
                key: true,
                label: true,
                type: true,
                required: true,
                unique: true,
                indexed: true,
                isSystem: true,
                defaultValue: true,
                validation: true,
              },
            },
          },
        },
        relations: {
          where: { deletedAt: null },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            name: true,
            sourceModelId: true,
            targetModelId: true,
            sourceKey: true,
            targetKey: true,
            type: true,
            onDelete: true,
            required: true,
          },
        },
      },
    });
    if (!snapshot) this.support.notFound('application');

    const activeModels = snapshot.models.filter(
      ({ status }) => status !== DataModelStatus.DEPRECATED,
    );
    const activeModelIds = new Set(activeModels.map(({ id }) => id));
    const warnings: SqlExportWarning[] = [];
    const availableRelations = snapshot.relations.filter((relation) => {
      const available =
        activeModelIds.has(relation.sourceModelId) &&
        activeModelIds.has(relation.targetModelId);
      if (!available && dto.scope === SchemaSqlExportScope.FULL_SCHEMA)
        warnings.push({
          code: 'RELATION_WITH_DEPRECATED_MODEL_SKIPPED',
          path: `relations.${relation.id}`,
          message:
            'The relation was omitted because one of its models is deprecated.',
        });
      return available;
    });

    let models = activeModels;
    let relations = availableRelations;
    if (dto.scope === SchemaSqlExportScope.RELATION) {
      const relation = snapshot.relations.find(
        ({ id }) => id === dto.relationId,
      );
      if (!relation) this.support.notFound('relation');
      if (
        !activeModelIds.has(relation.sourceModelId) ||
        !activeModelIds.has(relation.targetModelId)
      )
        throw new ConflictException({
          code: 'SQL_EXPORT_RELATION_MODEL_UNAVAILABLE',
          message:
            'The relation references a deprecated or unavailable data model.',
        });
      relations = [relation];
      const requiredIds = new Set([
        relation.sourceModelId,
        relation.targetModelId,
      ]);
      models = activeModels.filter(({ id }) => requiredIds.has(id));
    }

    const fieldCount = models.reduce(
      (total, model) => total + model.fields.length,
      0,
    );
    if (models.length > MAX_EXPORT_MODELS || fieldCount > MAX_EXPORT_FIELDS)
      throw new PayloadTooLargeException({
        code: 'SQL_EXPORT_LIMIT_EXCEEDED',
        message: 'The schema is too large for a synchronous SQL export.',
      });

    let rendered: ReturnType<PostgresqlDdlRendererService['compile']>;
    try {
      rendered = this.renderer.compile({
        application: {
          id: snapshot.id,
          name: snapshot.name,
          slug: snapshot.slug,
        },
        dialect: dto.dialect,
        scope: dto.scope,
        includeIndexes: dto.includeIndexes,
        models,
        relations,
        warnings,
      });
    } catch (error) {
      if (error instanceof SqlExportCompilationError)
        throw new ConflictException({
          code: error.code,
          message: error.message,
          path: error.path,
        });
      throw error;
    }
    const byteLength = Buffer.byteLength(rendered.content, 'utf8');
    if (byteLength > MAX_EXPORT_BYTES)
      throw new PayloadTooLargeException({
        code: 'SQL_EXPORT_LIMIT_EXCEEDED',
        message: 'The generated SQL artifact exceeds the synchronous limit.',
      });

    const sourceRevision = snapshot.draft?.revision ?? snapshot.version;
    await this.prisma.$transaction((tx) =>
      this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        applicationId,
        action: 'SCHEMA_SQL_EXPORTED',
        resource: 'DataSchema',
        resourceId: dto.relationId ?? applicationId,
        newValue: {
          scope: dto.scope,
          relationId: dto.relationId ?? null,
          dialect: dto.dialect,
          includeIndexes: dto.includeIndexes,
          checksum: rendered.checksum,
          byteLength,
          sourceRevision,
        },
      }),
    );

    return this.support.response(lang, 'data.schemaSql.exported', {
      artifact: {
        dialect: dto.dialect,
        representation: 'NORMALIZED_DDL',
        safeToExecuteAgainstSmartWebDatabase: false,
        filename: rendered.filename,
        content: rendered.content,
        sql: rendered.content,
        checksum: rendered.checksum,
        sourceRevision,
        warnings: rendered.warnings,
        scope: {
          type: dto.scope,
          ...(dto.relationId ? { relationId: dto.relationId } : {}),
        },
        prerequisites: rendered.prerequisites,
      },
    });
  }
}
