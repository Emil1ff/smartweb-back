import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ApplicationRecordScope, Prisma } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import {
  CreateRecordDto,
  RecordPrincipalAction,
  UpdateRecordDto,
} from '@/modules/records/dto/record.dto';
import { RecordAccessService } from '@/modules/records/services/record-access.service';
import { RecordRelationService } from '@/modules/records/services/record-relation.service';
import { RecordSchemaService } from '@/modules/records/services/record-schema.service';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { FileAssetReferenceService } from '@/modules/files/services/file-asset-reference.service';
import { RecordPrincipalService } from '@/modules/records/services/record-principal.service';
import { SchemaChangePlansService } from '@/modules/data-schema/services/schema-change-plans.service';

@Injectable()
export class RecordsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly schema: RecordSchemaService,
    private readonly access: RecordAccessService,
    private readonly relations: RecordRelationService,
    private readonly mutation: ApplicationMutationService,
    private readonly fileReferences: FileAssetReferenceService,
    private readonly recordPrincipals: RecordPrincipalService,
    private readonly schemaChanges: SchemaChangePlansService,
  ) {}

  async principals(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    modelKey: string,
    action: RecordPrincipalAction,
  ) {
    const { role, recordScopes } = await this.schema.resolve(
      actor,
      applicationId,
      modelKey,
      action,
    );
    if (
      !this.access.isManager(actor, role, recordScopes) ||
      (!actor.isRoot &&
        role !== 'APPLICATION_OWNER' &&
        !recordScopes.includes(ApplicationRecordScope.ALL))
    )
      throw new ForbiddenException({
        code: 'RECORD_PRINCIPAL_DIRECTORY_FORBIDDEN',
        message:
          'ALL record scope is required to access the assignment directory.',
      });
    const memberships = await this.prisma.applicationMembership.findMany({
      where: {
        applicationId,
        status: 'ACTIVE',
        deletedAt: null,
        user: { isActive: true, deletedAt: null },
      },
      select: {
        userId: true,
        role: true,
        profile: { select: { displayName: true, avatar: true } },
        user: {
          select: {
            username: true,
            email: true,
            profile: {
              select: { firstName: true, lastName: true, avatar: true },
            },
          },
        },
        roles: {
          where: { role: { isActive: true, deletedAt: null } },
          select: { role: { select: { id: true, name: true } } },
        },
      },
      orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
    });
    return this.response(lang, 'records.principals.retrieved', {
      principals: memberships.map((membership) => {
        const profileName = [
          membership.user.profile?.firstName,
          membership.user.profile?.lastName,
        ]
          .filter(Boolean)
          .join(' ');
        return {
          id: membership.userId,
          displayName:
            membership.profile?.displayName ||
            profileName ||
            membership.user.username,
          username: membership.user.username,
          email: membership.user.email,
          avatar: membership.profile?.avatar ?? membership.user.profile?.avatar,
          membershipRole: membership.role,
          roles: membership.roles.map(({ role: assignedRole }) => assignedRole),
        };
      }),
    });
  }

  async create(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    modelKey: string,
    dto: CreateRecordDto,
  ) {
    const {
      application,
      model,
      role,
      recordScopes,
      runtimeScope,
      schema: releaseSchema,
      releaseVersion,
    } = await this.schema.resolve(actor, applicationId, modelKey, 'Create');
    const data = this.schema.normalize(dto.data, model.fields);
    const fileReferences = await this.fileReferences.validate(
      applicationId,
      data,
      model.fields,
    );
    const manager = this.access.isManager(actor, role, recordScopes);
    const { ownerId, assignedTo } = await this.recordPrincipals.resolveCreate({
      actor,
      applicationId,
      membershipUserId: runtimeScope.membership?.userId,
      manager,
      requestedOwnerId: dto.ownerId,
      requestedAssigneeId: dto.assignedTo,
    });
    try {
      const createdRecord = await this.prisma.$transaction(async (tx) => {
        await this.schemaChanges.assertRuntimeWritable(
          tx,
          applicationId,
          model.id,
          releaseVersion,
        );
        const record = await tx.applicationRecord.create({
          data: {
            applicationId,
            modelId: model.id,
            schemaVersion: model.version,
            data,
            ownerId,
            assignedTo,
            createdBy: actor.id,
            updatedBy: actor.id,
          },
        });
        await this.syncValues(
          tx,
          applicationId,
          model.id,
          record.id,
          data,
          model.fields,
        );
        await this.fileReferences.sync(tx, record.id, fileReferences);
        await this.relations.replace(tx, {
          actor,
          applicationId,
          modelId: model.id,
          recordId: record.id,
          relations: dto.relations,
          scope: runtimeScope,
          schema: releaseSchema,
          requireComplete: true,
        });
        await this.mutation.audit(tx, {
          actorId: actor.id,
          workspaceId: application.workspaceId,
          action: 'RECORD_CREATED',
          resource: 'ApplicationRecord',
          resourceId: record.id,
          newValue: { applicationId, modelId: model.id, modelKey },
        });
        await this.mutation.event(
          tx,
          'application.record.created.v1',
          'ApplicationRecord',
          record.id,
          {
            applicationId,
            workspaceId: application.workspaceId,
            modelId: model.id,
            modelKey,
            actorId: actor.id,
          },
        );
        return record;
      });
      return this.response(lang, 'records.created', {
        record: this.view(createdRecord, model.fields),
      });
    } catch (error) {
      this.unique(error);
    }
  }

  async get(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    modelKey: string,
    recordId: string,
  ) {
    return this.getWithMessage(
      lang,
      actor,
      applicationId,
      modelKey,
      recordId,
      'records.retrieved',
    );
  }

  async update(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    modelKey: string,
    recordId: string,
    dto: UpdateRecordDto,
  ) {
    const {
      application,
      model,
      role,
      recordScopes,
      runtimeScope,
      schema: releaseSchema,
      releaseVersion,
    } = await this.schema.resolve(actor, applicationId, modelKey, 'Update');
    const current = await this.access.find(
      actor,
      role,
      applicationId,
      model.id,
      model.ownershipMode,
      recordId,
      recordScopes,
    );
    const currentData = this.object(current.data);
    const patch = dto.data
      ? this.schema.normalize(dto.data, model.fields, true)
      : {};
    const activeCurrent = this.schema.project(current.data, model.fields);
    const normalized = this.schema.normalize(
      { ...activeCurrent, ...patch },
      model.fields,
    );
    const data = { ...currentData, ...normalized } as Prisma.InputJsonValue;
    const fileReferences = await this.fileReferences.validate(
      applicationId,
      normalized,
      model.fields,
    );
    const manager = this.access.isManager(actor, role, recordScopes);
    await this.recordPrincipals.assertActive(
      applicationId,
      [dto.ownerId, dto.assignedTo].filter(
        (value): value is string => manager && Boolean(value),
      ),
    );
    try {
      const updatedRecord = await this.prisma.$transaction(async (tx) => {
        await this.schemaChanges.assertRuntimeWritable(
          tx,
          applicationId,
          model.id,
          releaseVersion,
        );
        const result = await tx.applicationRecord.updateMany({
          where: {
            id: recordId,
            applicationId,
            modelId: model.id,
            version: dto.version,
            deletedAt: null,
          },
          data: {
            data,
            schemaVersion: model.version,
            updatedBy: actor.id,
            ...(manager && dto.ownerId ? { ownerId: dto.ownerId } : {}),
            ...(manager && dto.assignedTo
              ? { assignedTo: dto.assignedTo }
              : {}),
            version: { increment: 1 },
          },
        });
        if (!result.count)
          throw new ConflictException({
            code: 'RECORD_VERSION_CONFLICT',
            message: 'Record was changed by another request.',
          });
        await tx.recordIndexValue.deleteMany({ where: { recordId } });
        await tx.recordUniqueValue.deleteMany({ where: { recordId } });
        await this.syncValues(
          tx,
          applicationId,
          model.id,
          recordId,
          normalized,
          model.fields,
        );
        await this.fileReferences.sync(tx, recordId, fileReferences);
        if (dto.relations)
          await this.relations.replace(tx, {
            actor,
            applicationId,
            modelId: model.id,
            recordId,
            relations: dto.relations,
            scope: runtimeScope,
            schema: releaseSchema,
          });
        await this.mutation.audit(tx, {
          actorId: actor.id,
          workspaceId: application.workspaceId,
          action: 'RECORD_UPDATED',
          resource: 'ApplicationRecord',
          resourceId: recordId,
          newValue: {
            applicationId,
            modelId: model.id,
            changedFields: Object.keys(patch),
          },
        });
        await this.mutation.event(
          tx,
          'application.record.updated.v1',
          'ApplicationRecord',
          recordId,
          {
            applicationId,
            workspaceId: application.workspaceId,
            modelId: model.id,
            modelKey,
            actorId: actor.id,
          },
        );
        return tx.applicationRecord.findUniqueOrThrow({
          where: { id: recordId },
        });
      });
      return this.response(lang, 'records.updated', {
        record: this.view(updatedRecord, model.fields),
      });
    } catch (error) {
      this.unique(error);
    }
  }

  async related(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    modelKey: string,
    recordId: string,
    relationKey: string,
  ) {
    const {
      model,
      role,
      recordScopes,
      schema: releaseSchema,
    } = await this.schema.resolve(actor, applicationId, modelKey, 'View');
    await this.access.find(
      actor,
      role,
      applicationId,
      model.id,
      model.ownershipMode,
      recordId,
      recordScopes,
    );
    const relation = releaseSchema.relations.find(
      (candidate) =>
        candidate.deletedAt === null &&
        ((candidate.sourceModelId === model.id &&
          candidate.sourceKey === relationKey) ||
          (candidate.targetModelId === model.id &&
            candidate.targetKey === relationKey)),
    );
    if (!relation)
      throw new ConflictException({
        code: 'RECORD_RELATION_NOT_FOUND',
        message: 'Relation was not found for this model.',
      });
    const currentIsSource = relation.sourceModelId === model.id;
    const edges = await this.prisma.recordRelation.findMany({
      where: {
        relationId: relation.id,
        ...(currentIsSource
          ? { sourceRecordId: recordId }
          : { targetRecordId: recordId }),
      },
      select: currentIsSource
        ? { targetRecordId: true }
        : { sourceRecordId: true },
    });
    const relatedModelId = currentIsSource
      ? relation.targetModelId
      : relation.sourceModelId;
    const relatedModel = releaseSchema.models.find(
      ({ id }) => id === relatedModelId,
    );
    if (!relatedModel)
      throw new ConflictException({
        code: 'RECORD_RELATION_MODEL_NOT_PUBLISHED',
        message: 'The related model is not part of the active release.',
      });
    const { role: relatedRole, recordScopes: relatedRecordScopes } =
      await this.schema.resolve(actor, applicationId, relatedModel.key, 'View');
    const ids = edges.map((edge) =>
      currentIsSource
        ? (edge as { targetRecordId: string }).targetRecordId
        : (edge as { sourceRecordId: string }).sourceRecordId,
    );
    const records = await this.prisma.applicationRecord.findMany({
      where: {
        id: { in: ids },
        applicationId,
        modelId: relatedModelId,
        deletedAt: null,
        ...this.access.scope(
          actor,
          relatedRole,
          relatedModel.ownershipMode,
          relatedRecordScopes,
        ),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    return this.response(lang, 'records.relations.retrieved', {
      relation: {
        id: relation.id,
        key: relationKey,
        type: relation.type,
        modelKey: relatedModel.key,
      },
      records: records.map((record) => this.view(record, relatedModel.fields)),
    });
  }

  async remove(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    modelKey: string,
    recordId: string,
    expectedVersion: number,
  ) {
    const {
      application,
      model,
      role,
      recordScopes,
      schema: releaseSchema,
      releaseVersion,
    } = await this.schema.resolve(actor, applicationId, modelKey, 'Delete');
    await this.access.find(
      actor,
      role,
      applicationId,
      model.id,
      model.ownershipMode,
      recordId,
      recordScopes,
    );
    const deletedIds = await this.prisma.$transaction(async (tx) => {
      await this.schemaChanges.assertRuntimeWritable(
        tx,
        applicationId,
        model.id,
        releaseVersion,
        true,
      );
      const ids = await this.relations.deleteGraph(
        tx,
        applicationId,
        recordId,
        actor.id,
        releaseSchema,
        expectedVersion,
      );
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        action: 'RECORD_DELETED',
        resource: 'ApplicationRecord',
        resourceId: recordId,
        newValue: {
          applicationId,
          modelId: model.id,
          cascadeCount: ids.length - 1,
        },
      });
      await this.mutation.event(
        tx,
        'application.record.deleted.v1',
        'ApplicationRecord',
        recordId,
        {
          applicationId,
          workspaceId: application.workspaceId,
          modelId: model.id,
          modelKey,
          actorId: actor.id,
          deletedIds: ids,
        },
      );
      return ids;
    });
    return this.response(lang, 'records.deleted', { id: recordId, deletedIds });
  }

  private async getWithMessage(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    modelKey: string,
    recordId: string,
    key: Parameters<typeof buildLocalizedResponse>[1]['messageKey'],
  ) {
    const { model, role, recordScopes } = await this.schema.resolve(
      actor,
      applicationId,
      modelKey,
      'View',
    );
    const record = await this.access.find(
      actor,
      role,
      applicationId,
      model.id,
      model.ownershipMode,
      recordId,
      recordScopes,
    );
    return this.response(lang, key, {
      record: this.view(record, model.fields),
    });
  }

  private async syncValues(
    tx: Prisma.TransactionClient,
    applicationId: string,
    modelId: string,
    recordId: string,
    data: Record<string, Prisma.JsonValue>,
    fields: Prisma.DataFieldGetPayload<Record<string, never>>[],
  ) {
    const indexed = fields.flatMap((field) => {
      const value = data[field.key];
      if (!(
        field.indexed ||
        field.searchable ||
        field.sortable ||
        field.unique
      ))
        return [];
      const index = this.schema.indexValue(field, value);
      return index ? [{ applicationId, modelId, recordId, ...index }] : [];
    });
    if (indexed.length) await tx.recordIndexValue.createMany({ data: indexed });
    const unique = fields.flatMap((field) => {
      const value = data[field.key];
      return field.unique && value !== null && value !== undefined
        ? [
            {
              applicationId,
              modelId,
              recordId,
              fieldId: field.id,
              valueHash: this.schema.uniqueHash(field, value),
            },
          ]
        : [];
    });
    if (unique.length) await tx.recordUniqueValue.createMany({ data: unique });
  }

  private view(
    record: {
      id: string;
      data: Prisma.JsonValue;
      ownerId: string | null;
      assignedTo: string | null;
      schemaVersion: number;
      version: number;
      createdBy: string;
      updatedBy: string;
      createdAt: Date;
      updatedAt: Date;
    },
    fields: Prisma.DataFieldGetPayload<Record<string, never>>[],
  ) {
    return {
      id: record.id,
      ...this.schema.project(record.data, fields),
      ownerId: record.ownerId,
      assignedTo: record.assignedTo,
      schemaVersion: record.schemaVersion,
      version: record.version,
      createdBy: record.createdBy,
      updatedBy: record.updatedBy,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  private object(value: Prisma.JsonValue): Record<string, Prisma.JsonValue> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, Prisma.JsonValue>)
      : {};
  }

  private response(
    lang: string,
    messageKey: Parameters<typeof buildLocalizedResponse>[1]['messageKey'],
    data: Record<string, unknown>,
  ) {
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey,
      data,
      domain: 'records',
    });
  }

  private unique(error: unknown): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    )
      throw new ConflictException({
        code: 'RECORD_UNIQUE_CONFLICT',
        message: 'A unique field or relation value is already in use.',
      });
    throw error;
  }
}
