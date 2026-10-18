import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  ConfirmSchemaDeletionDto,
  CreateFieldDto,
  UpdateFieldDto,
} from '@/modules/data-schema/dto/data-schema.dto';
import { SchemaSupportService } from '@/modules/data-schema/services/schema-support.service';
import { SchemaImpactService } from '@/modules/data-schema/services/schema-impact.service';
import { SchemaChangePlansService } from '@/modules/data-schema/services/schema-change-plans.service';
import { assertFieldValidationConfig } from '@/modules/data-schema/services/record-value.service';

@Injectable()
export class FieldsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: SchemaSupportService,
    private readonly impact: SchemaImpactService,
    private readonly plans: SchemaChangePlansService,
  ) {}

  async create(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    modelId: string,
    dto: CreateFieldDto,
  ) {
    const { application } = await this.support.write(actor, applicationId);
    assertFieldValidationConfig({
      key: dto.key,
      type: dto.type,
      validation: (dto.validation ?? null) as Prisma.JsonValue | null,
    });
    try {
      const field = await this.prisma.$transaction(async (tx) => {
        await this.plans.assertSchemaMutable(tx, applicationId, [modelId]);
        const model = await tx.dataModel.findFirst({
          where: { id: modelId, applicationId, deletedAt: null },
          select: { id: true },
        });
        if (!model) this.support.notFound('model');
        await tx.$executeRaw`
          SELECT pg_advisory_xact_lock(
            hashtextextended(
              ${`${applicationId}:schema-key:${modelId}:${dto.key}`},
              0
            )
          )
        `;
        const relation = await tx.dataRelation.findFirst({
          where: {
            applicationId,
            deletedAt: null,
            OR: [
              { sourceModelId: modelId, sourceKey: dto.key },
              { targetModelId: modelId, targetKey: dto.key },
            ],
          },
          select: { id: true },
        });
        if (relation)
          throw new ConflictException({
            code: 'SCHEMA_KEY_RESERVED_BY_RELATION',
            message:
              'This key is already used by a relation. Relation keys are selected as linked records and cannot be ordinary fields.',
          });
        if (
          dto.required ||
          dto.unique ||
          dto.indexed ||
          dto.searchable ||
          dto.sortable ||
          dto.validation !== undefined
        )
          await this.requirePlanWhenRecordsExist(
            tx,
            applicationId,
            modelId,
            true,
          );
        const order = await tx.dataField.count({ where: { modelId } });
        const created = await tx.dataField.create({
          data: {
            modelId,
            key: dto.key,
            label: dto.label.trim(),
            type: dto.type,
            required: dto.required,
            unique: dto.unique,
            indexed: dto.indexed || dto.unique,
            searchable: dto.searchable,
            sortable: dto.sortable,
            defaultValue: dto.defaultValue as Prisma.InputJsonValue | undefined,
            validation: dto.validation as Prisma.InputJsonValue | undefined,
            presentation: dto.presentation as Prisma.InputJsonValue | undefined,
            order,
          },
        });
        await tx.dataModel.update({
          where: { id: modelId },
          data: { version: { increment: 1 } },
        });
        await this.support.changed(tx, {
          actorId: actor.id,
          applicationId,
          workspaceId: application.workspaceId,
          action: 'CREATED',
          resource: 'DataField',
          resourceId: created.id,
          payload: { modelId, fieldId: created.id, key: created.key },
        });
        return created;
      });
      return this.support.response(lang, 'data.field.created', { field });
    } catch (error) {
      this.unique(error);
    }
  }

  async update(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    modelId: string,
    fieldId: string,
    dto: UpdateFieldDto,
  ) {
    const { application } = await this.support.write(actor, applicationId);
    const { version, ...changes } = dto;
    const field = await this.prisma.$transaction(async (tx) => {
      await this.plans.assertSchemaMutable(tx, applicationId, [modelId]);
      const model = await tx.dataModel.findFirst({
        where: { id: modelId, applicationId, deletedAt: null },
        select: { id: true },
      });
      if (!model) this.support.notFound('model');
      const current = await tx.dataField.findFirst({
        where: { id: fieldId, modelId, isDeprecated: false },
      });
      if (!current) this.support.notFound('field');
      if (changes.validation !== undefined)
        assertFieldValidationConfig({
          key: current.key,
          type: current.type,
          validation: changes.validation as Prisma.JsonValue,
        });
      if (current.isSystem && (dto.required === false || dto.unique === false))
        throw new BadRequestException({
          code: 'SYSTEM_FIELD_INVARIANT',
          message: 'System field constraints cannot be weakened.',
        });
      const constraintsChanged =
        (changes.required !== undefined &&
          changes.required !== current.required) ||
        (changes.unique !== undefined && changes.unique !== current.unique) ||
        (changes.indexed !== undefined &&
          changes.indexed !== current.indexed) ||
        (changes.searchable !== undefined &&
          changes.searchable !== current.searchable) ||
        (changes.sortable !== undefined &&
          changes.sortable !== current.sortable) ||
        (changes.validation !== undefined &&
          JSON.stringify(changes.validation) !==
            JSON.stringify(current.validation));
      if (constraintsChanged)
        await this.requirePlanWhenRecordsExist(
          tx,
          applicationId,
          modelId,
          false,
        );
      const result = await tx.dataField.updateMany({
        where: { id: fieldId, modelId, version, isDeprecated: false },
        data: {
          ...changes,
          defaultValue: changes.defaultValue as
            Prisma.InputJsonValue | undefined,
          validation: changes.validation as Prisma.InputJsonValue | undefined,
          presentation: changes.presentation as
            Prisma.InputJsonValue | undefined,
          ...(changes.unique ? { indexed: true } : {}),
          version: { increment: 1 },
        },
      });
      if (!result.count)
        throw new ConflictException({
          code: 'FIELD_VERSION_CONFLICT',
          message: 'Field was changed by another request.',
        });
      await tx.dataModel.update({
        where: { id: modelId },
        data: { version: { increment: 1 } },
      });
      await this.support.changed(tx, {
        actorId: actor.id,
        applicationId,
        workspaceId: application.workspaceId,
        action: 'UPDATED',
        resource: 'DataField',
        resourceId: fieldId,
        payload: { modelId, fieldId },
      });
      return tx.dataField.findUniqueOrThrow({ where: { id: fieldId } });
    });
    return this.support.response(lang, 'data.field.updated', { field });
  }

  async remove(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    modelId: string,
    fieldId: string,
    dto: ConfirmSchemaDeletionDto,
  ) {
    const { application } = await this.support.write(actor, applicationId);
    await this.model(applicationId, modelId);
    const field = await this.field(modelId, fieldId);
    if (field.isSystem)
      throw new BadRequestException({
        code: 'SYSTEM_FIELD_DELETE_BLOCKED',
        message: 'System fields cannot be deleted.',
      });
    await this.prisma.$transaction(async (tx) => {
      await this.plans.assertSchemaMutable(tx, applicationId, [modelId]);
      const impact = await this.impact.verifyField(
        tx,
        applicationId,
        modelId,
        fieldId,
        dto,
      );
      await tx.dataField.update({
        where: { id: fieldId },
        data: { isDeprecated: true, version: { increment: 1 } },
      });
      await tx.dataModel.update({
        where: { id: modelId },
        data: { version: { increment: 1 } },
      });
      await this.support.changed(tx, {
        actorId: actor.id,
        applicationId,
        workspaceId: application.workspaceId,
        action: 'DEPRECATED',
        resource: 'DataField',
        resourceId: fieldId,
        payload: { modelId, fieldId, impact },
      });
    });
    return this.support.response(lang, 'data.field.deleted', { id: fieldId });
  }

  private async model(applicationId: string, modelId: string) {
    const model = await this.prisma.dataModel.findFirst({
      where: { id: modelId, applicationId, deletedAt: null },
    });
    if (!model) this.support.notFound('model');
    return model;
  }

  private async field(modelId: string, fieldId: string) {
    const field = await this.prisma.dataField.findFirst({
      where: { id: fieldId, modelId, isDeprecated: false },
    });
    if (!field) this.support.notFound('field');
    return field;
  }

  private unique(error: unknown): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    )
      throw new ConflictException({
        code: 'FIELD_KEY_TAKEN',
        message: 'Field key is already used in this model.',
      });
    throw error;
  }

  private async requirePlanWhenRecordsExist(
    tx: Prisma.TransactionClient,
    applicationId: string,
    modelId: string,
    creating: boolean,
  ) {
    const application = await tx.application.findUniqueOrThrow({
      where: { id: applicationId },
      select: { publishedVersion: true },
    });
    const activeSchema = await this.plans.activeReleaseSchema(
      tx,
      applicationId,
      application.publishedVersion,
    );
    const modelWasPublished = Boolean(
      activeSchema?.models.some(({ id }) => id === modelId),
    );
    const record = await tx.applicationRecord.findFirst({
      where: { applicationId, modelId, deletedAt: null },
      select: { id: true },
    });
    if (modelWasPublished || record)
      throw new ConflictException({
        code: 'SCHEMA_CHANGE_PLAN_REQUIRED',
        message: creating
          ? 'Create the field as optional and unindexed, then propose its release-safe constraint/index plan.'
          : 'Constraint and index changes for a published model require a release-safe schema change plan.',
        modelId,
      });
  }
}
