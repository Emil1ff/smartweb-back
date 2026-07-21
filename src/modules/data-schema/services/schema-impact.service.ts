import { createHash } from 'node:crypto';
import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import type { ConfirmSchemaDeletionDto } from '@/modules/data-schema/dto/data-schema.dto';
import { SchemaSupportService } from '@/modules/data-schema/services/schema-support.service';

type SchemaDb = PrismaService | Prisma.TransactionClient;
type ResourceKind = 'model' | 'field' | 'relation';

type ResourceState = {
  kind: ResourceKind;
  id: string;
  applicationId: string;
  version: number;
  key?: string;
  modelId?: string;
  modelKey?: string;
};

@Injectable()
export class SchemaImpactService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: SchemaSupportService,
  ) {}

  async previewModel(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    modelId: string,
  ) {
    await this.support.write(actor, applicationId);
    return this.preview(
      lang,
      await this.modelState(this.prisma, applicationId, modelId),
    );
  }

  async previewField(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    modelId: string,
    fieldId: string,
  ) {
    await this.support.write(actor, applicationId);
    return this.preview(
      lang,
      await this.fieldState(this.prisma, applicationId, modelId, fieldId),
    );
  }

  async previewRelation(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    relationId: string,
  ) {
    await this.support.write(actor, applicationId);
    return this.preview(
      lang,
      await this.relationState(this.prisma, applicationId, relationId),
    );
  }

  async verifyModel(
    tx: Prisma.TransactionClient,
    applicationId: string,
    modelId: string,
    dto: ConfirmSchemaDeletionDto,
  ) {
    await this.lock(tx, 'DataModel', modelId);
    return this.verify(
      tx,
      await this.modelState(tx, applicationId, modelId),
      dto,
    );
  }

  async verifyField(
    tx: Prisma.TransactionClient,
    applicationId: string,
    modelId: string,
    fieldId: string,
    dto: ConfirmSchemaDeletionDto,
  ) {
    await this.lock(tx, 'DataField', fieldId);
    return this.verify(
      tx,
      await this.fieldState(tx, applicationId, modelId, fieldId),
      dto,
    );
  }

  async verifyRelation(
    tx: Prisma.TransactionClient,
    applicationId: string,
    relationId: string,
    dto: ConfirmSchemaDeletionDto,
  ) {
    await this.lock(tx, 'DataRelation', relationId);
    return this.verify(
      tx,
      await this.relationState(tx, applicationId, relationId),
      dto,
    );
  }

  private async preview(lang: string, state: ResourceState) {
    const impact = await this.calculate(this.prisma, state);
    return this.support.response(lang, 'data.schemaImpact.previewed', {
      impact,
      impactToken: this.token(impact),
      requiredConfirmation: this.confirmation(state.kind),
    });
  }

  private async verify(
    db: Prisma.TransactionClient,
    state: ResourceState,
    dto: ConfirmSchemaDeletionDto,
  ) {
    await this.lockDraft(db, state.applicationId);
    if (state.version !== dto.version)
      throw new ConflictException({
        code: 'SCHEMA_RESOURCE_VERSION_CONFLICT',
        message: 'Schema resource was changed by another request.',
      });
    const impact = await this.calculate(db, state);
    if (this.token(impact) !== dto.impactToken)
      throw new ConflictException({
        code: 'SCHEMA_IMPACT_CHANGED',
        message: 'Schema impact changed. Request a new preview.',
      });
    if (dto.confirmation !== this.confirmation(state.kind))
      throw new ConflictException({
        code: 'SCHEMA_CONFIRMATION_INVALID',
        message: 'Schema deletion confirmation text is invalid.',
      });
    if (impact.blockers.length)
      throw new ConflictException({
        code: 'SCHEMA_DELETION_BLOCKED',
        message: 'Resolve schema dependencies before deleting this resource.',
        errors: impact.blockers,
      });
    return impact;
  }

  private async calculate(db: SchemaDb, state: ResourceState) {
    const [draftReferences, publishedReferences] = await Promise.all([
      this.draftReferences(db, state),
      this.publishedReferences(db, state),
    ]);
    if (state.kind === 'model') {
      const [activeRecords, sourceRelations, targetRelations, permissions] =
        await Promise.all([
          db.applicationRecord.count({
            where: {
              applicationId: state.applicationId,
              modelId: state.id,
              deletedAt: null,
            },
          }),
          db.dataRelation.count({
            where: {
              applicationId: state.applicationId,
              sourceModelId: state.id,
              deletedAt: null,
            },
          }),
          db.dataRelation.count({
            where: {
              applicationId: state.applicationId,
              targetModelId: state.id,
              deletedAt: null,
            },
          }),
          db.applicationPermission.count({
            where: {
              applicationId: state.applicationId,
              code: { startsWith: `${state.key}.` },
              isActive: true,
            },
          }),
        ]);
      const blockers = [
        ...(activeRecords
          ? [{ code: 'MODEL_HAS_RECORDS', count: activeRecords }]
          : []),
        ...(sourceRelations + targetRelations
          ? [
              {
                code: 'MODEL_HAS_RELATIONS',
                count: sourceRelations + targetRelations,
              },
            ]
          : []),
        ...(draftReferences.length
          ? [
              {
                code: 'MODEL_HAS_DRAFT_REFERENCES',
                count: draftReferences.length,
              },
            ]
          : []),
      ];
      return {
        resource: state,
        dependencies: {
          activeRecords,
          sourceRelations,
          targetRelations,
          activePermissions: permissions,
          draftReferences,
          publishedReferences,
        },
        destructive: permissions > 0 || publishedReferences.length > 0,
        blockers,
        warnings: [
          ...(permissions
            ? [
                {
                  code: 'MODEL_PERMISSIONS_WILL_BE_DEACTIVATED',
                  count: permissions,
                },
              ]
            : []),
          ...(publishedReferences.length
            ? [
                {
                  code: 'PUBLISHED_VERSION_RETAINS_MODEL_REFERENCE',
                  count: publishedReferences.length,
                },
              ]
            : []),
        ],
      };
    }
    if (state.kind === 'field') {
      const [recordsWithValue, indexValues, uniqueValues] = await Promise.all([
        db.applicationRecord.count({
          where: {
            applicationId: state.applicationId,
            modelId: state.modelId,
            deletedAt: null,
            data: { path: [state.key!], not: Prisma.DbNull },
          },
        }),
        db.recordIndexValue.count({ where: { fieldId: state.id } }),
        db.recordUniqueValue.count({ where: { fieldId: state.id } }),
      ]);
      const blockers = draftReferences.length
        ? [
            {
              code: 'FIELD_HAS_DRAFT_REFERENCES',
              count: draftReferences.length,
            },
          ]
        : [];
      return {
        resource: state,
        dependencies: {
          recordsWithValue,
          indexValues,
          uniqueValues,
          draftReferences,
          publishedReferences,
        },
        destructive: recordsWithValue + indexValues + uniqueValues > 0,
        blockers,
        warnings: [
          ...(recordsWithValue
            ? [
                {
                  code: 'FIELD_VALUES_REMAIN_IN_RECORD_DATA',
                  count: recordsWithValue,
                },
              ]
            : []),
          ...(publishedReferences.length
            ? [
                {
                  code: 'PUBLISHED_VERSION_RETAINS_FIELD_REFERENCE',
                  count: publishedReferences.length,
                },
              ]
            : []),
        ],
      };
    }
    const recordEdges = await db.recordRelation.count({
      where: { applicationId: state.applicationId, relationId: state.id },
    });
    return {
      resource: state,
      dependencies: { recordEdges, draftReferences, publishedReferences },
      destructive: recordEdges > 0,
      blockers: [],
      warnings: [
        ...(recordEdges
          ? [{ code: 'RELATION_EDGES_WILL_BE_DELETED', count: recordEdges }]
          : []),
        ...(publishedReferences.length
          ? [
              {
                code: 'PUBLISHED_VERSION_RETAINS_RELATION_REFERENCE',
                count: publishedReferences.length,
              },
            ]
          : []),
      ],
    };
  }

  private async draftReferences(db: SchemaDb, state: ResourceState) {
    const [pages, components] = await Promise.all([
      db.builderPage.findMany({
        where: { applicationId: state.applicationId, deletedAt: null },
        select: { id: true, dataBindings: true },
      }),
      db.builderComponent.findMany({
        where: {
          applicationId: state.applicationId,
          deletedAt: null,
          page: { deletedAt: null },
        },
        select: { id: true, binding: true, config: true },
      }),
    ]);
    return [
      ...pages.flatMap((page) =>
        this.references(page.dataBindings, state)
          ? [`draft.pages.${page.id}.dataBindings`]
          : [],
      ),
      ...components.flatMap((component) => [
        ...(this.references(component.binding, state)
          ? [`draft.components.${component.id}.binding`]
          : []),
        ...(this.references(
          component.config,
          state,
          this.hasParentModelReference(component.binding, state),
        )
          ? [`draft.components.${component.id}.config`]
          : []),
      ]),
    ].sort();
  }

  private async publishedReferences(db: SchemaDb, state: ResourceState) {
    const application = await db.application.findUnique({
      where: { id: state.applicationId },
      select: { publishedVersion: true },
    });
    if (!application?.publishedVersion) return [];
    const published = await db.publishedVersion.findUnique({
      where: {
        applicationId_version: {
          applicationId: state.applicationId,
          version: application.publishedVersion,
        },
      },
      select: { snapshot: true },
    });
    return this.findReferencePaths(published?.snapshot, state, 'published');
  }

  private references(
    value: unknown,
    state: ResourceState,
    parentModelScoped = false,
  ) {
    if (state.kind !== 'field')
      return this.findReferencePaths(value, state, '').length > 0;
    const directIdentity = this.findReferencePaths(
      value,
      { ...state, key: undefined },
      '',
    );
    if (directIdentity.length) return true;
    if (!parentModelScoped && !this.hasParentModelReference(value, state))
      return false;
    return this.findReferencePaths(value, state, '').length > 0;
  }

  private hasParentModelReference(value: unknown, state: ResourceState) {
    if (state.kind !== 'field') return true;
    const serialized = JSON.stringify(value);
    return Boolean(
      serialized &&
      ((state.modelId && serialized.includes(state.modelId)) ||
        (state.modelKey &&
          serialized.includes(JSON.stringify(state.modelKey)))),
    );
  }

  private findReferencePaths(
    value: unknown,
    state: ResourceState,
    path: string,
  ): string[] {
    if (Array.isArray(value))
      return value.flatMap((entry, index) =>
        this.findReferencePaths(entry, state, `${path}[${index}]`),
      );
    if (!value || typeof value !== 'object') return [];
    const result: string[] = [];
    for (const [key, entry] of Object.entries(
      value as Record<string, unknown>,
    )) {
      const entryPath = path ? `${path}.${key}` : key;
      const idKey =
        state.kind === 'model'
          ? 'modelId'
          : state.kind === 'field'
            ? 'fieldId'
            : 'relationId';
      const keyNames =
        state.kind === 'model'
          ? ['model', 'modelKey']
          : state.kind === 'field'
            ? ['field', 'fieldKey', 'fields', 'columns']
            : ['relation', 'relationKey'];
      const idMatch = key === idKey && entry === state.id;
      const keyMatch = Boolean(
        state.key &&
        keyNames.includes(key) &&
        (entry === state.key ||
          (Array.isArray(entry) && entry.includes(state.key))),
      );
      if (idMatch || keyMatch) result.push(entryPath);
      result.push(...this.findReferencePaths(entry, state, entryPath));
    }
    return [...new Set(result)].sort();
  }

  private token(impact: Record<string, unknown>) {
    return createHash('sha256').update(JSON.stringify(impact)).digest('hex');
  }

  private confirmation(
    kind: ResourceKind,
  ): ConfirmSchemaDeletionDto['confirmation'] {
    return `DELETE_${kind.toUpperCase()}` as ConfirmSchemaDeletionDto['confirmation'];
  }

  private async modelState(
    db: SchemaDb,
    applicationId: string,
    modelId: string,
  ): Promise<ResourceState> {
    const model = await db.dataModel.findFirst({
      where: { id: modelId, applicationId, deletedAt: null },
      select: { id: true, applicationId: true, version: true, key: true },
    });
    if (!model) this.support.notFound('model');
    return { kind: 'model', ...model };
  }

  private async fieldState(
    db: SchemaDb,
    applicationId: string,
    modelId: string,
    fieldId: string,
  ): Promise<ResourceState> {
    const field = await db.dataField.findFirst({
      where: {
        id: fieldId,
        modelId,
        isDeprecated: false,
        model: { applicationId, deletedAt: null },
      },
      select: {
        id: true,
        modelId: true,
        version: true,
        key: true,
        model: { select: { applicationId: true, key: true } },
      },
    });
    if (!field) this.support.notFound('field');
    return {
      kind: 'field',
      id: field.id,
      modelId: field.modelId,
      version: field.version,
      key: field.key,
      modelKey: field.model.key,
      applicationId: field.model.applicationId,
    };
  }

  private async relationState(
    db: SchemaDb,
    applicationId: string,
    relationId: string,
  ): Promise<ResourceState> {
    const relation = await db.dataRelation.findFirst({
      where: { id: relationId, applicationId, deletedAt: null },
      select: { id: true, applicationId: true, version: true, sourceKey: true },
    });
    if (!relation) this.support.notFound('relation');
    return {
      kind: 'relation',
      id: relation.id,
      applicationId,
      version: relation.version,
      key: relation.sourceKey,
    };
  }

  private async lock(
    tx: Prisma.TransactionClient,
    table: 'DataModel' | 'DataField' | 'DataRelation',
    id: string,
  ) {
    await tx.$queryRawUnsafe(
      `SELECT id FROM "${table}" WHERE id = $1::uuid FOR UPDATE`,
      id,
    );
  }

  private async lockDraft(tx: Prisma.TransactionClient, applicationId: string) {
    await tx.$queryRaw`
      SELECT id
      FROM "ApplicationDraft"
      WHERE "applicationId" = ${applicationId}::uuid
      FOR UPDATE
    `;
  }
}
