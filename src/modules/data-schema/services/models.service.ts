import { ConflictException, Injectable } from '@nestjs/common';
import { ApplicationAccessMode, DataFieldType, Prisma } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  ConfirmSchemaDeletionDto,
  CreateModelDto,
  UpdateModelDto,
} from '@/modules/data-schema/dto/data-schema.dto';
import { SchemaSupportService } from '@/modules/data-schema/services/schema-support.service';
import { SchemaImpactService } from '@/modules/data-schema/services/schema-impact.service';
import { SchemaChangePlansService } from '@/modules/data-schema/services/schema-change-plans.service';
import { assertFieldValidationConfig } from '@/modules/data-schema/services/record-value.service';

const SYSTEM_FIELDS = [
  {
    key: 'id',
    label: 'ID',
    type: DataFieldType.TEXT,
    required: true,
    unique: true,
    indexed: true,
    sortable: true,
  },
  {
    key: 'created_at',
    label: 'Created at',
    type: DataFieldType.DATETIME,
    required: true,
    indexed: true,
    sortable: true,
  },
  {
    key: 'updated_at',
    label: 'Updated at',
    type: DataFieldType.DATETIME,
    required: true,
    sortable: true,
  },
  {
    key: 'created_by',
    label: 'Created by',
    type: DataFieldType.TEXT,
    required: true,
    indexed: true,
  },
  {
    key: 'owner_id',
    label: 'Owner',
    type: DataFieldType.TEXT,
    required: false,
    indexed: true,
  },
  {
    key: 'version',
    label: 'Version',
    type: DataFieldType.INTEGER,
    required: true,
    sortable: true,
  },
] as const;

@Injectable()
export class ModelsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: SchemaSupportService,
    private readonly impact: SchemaImpactService,
    private readonly plans: SchemaChangePlansService,
  ) {}

  async list(lang: string, actor: AuthenticatedUser, applicationId: string) {
    await this.support.read(actor, applicationId);
    const models = await this.prisma.dataModel.findMany({
      where: { applicationId, deletedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: {
        fields: { orderBy: [{ order: 'asc' }, { id: 'asc' }] },
        _count: { select: { sourceRelations: true, targetRelations: true } },
      },
    });
    return this.support.response(lang, 'data.models.retrieved', { models });
  }

  async get(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    modelId: string,
  ) {
    await this.support.read(actor, applicationId);
    const model = await this.prisma.dataModel.findFirst({
      where: { id: modelId, applicationId, deletedAt: null },
      include: {
        fields: { orderBy: [{ order: 'asc' }, { id: 'asc' }] },
        sourceRelations: { where: { deletedAt: null } },
        targetRelations: { where: { deletedAt: null } },
      },
    });
    if (!model) this.support.notFound('model');
    return this.support.response(lang, 'data.model.retrieved', { model });
  }

  async create(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: CreateModelDto,
  ) {
    const { application } = await this.support.write(actor, applicationId);
    const reserved = new Set<string>(SYSTEM_FIELDS.map(({ key }) => key));
    if (dto.fields.some(({ key }) => reserved.has(key)))
      throw new ConflictException({
        code: 'SYSTEM_FIELD_KEY_RESERVED',
        message: 'One of the field keys is reserved by the system.',
      });
    dto.fields.forEach((field) =>
      assertFieldValidationConfig({
        key: field.key,
        type: field.type,
        validation: (field.validation ?? null) as Prisma.JsonValue | null,
      }),
    );
    try {
      const model = await this.prisma.$transaction(async (tx) => {
        await this.plans.lockSchemaMutation(tx, applicationId, []);
        const created = await tx.dataModel.create({
          data: {
            applicationId,
            key: dto.key,
            name: dto.name.trim(),
            pluralName: dto.pluralName.trim(),
            description: dto.description?.trim(),
            icon: dto.icon,
            ownershipMode: dto.ownershipMode,
          },
        });
        await tx.dataField.createMany({
          data: [
            ...SYSTEM_FIELDS.map((field, order) => ({
              modelId: created.id,
              ...field,
              isSystem: true,
              searchable: field.key === 'id',
              order,
              presentation: { hiddenInForms: true },
            })),
            ...dto.fields.map((field, index) => ({
              modelId: created.id,
              key: field.key,
              label: field.label.trim(),
              type: field.type,
              required: field.required,
              unique: field.unique,
              indexed: field.indexed || field.unique,
              searchable: field.searchable,
              sortable: field.sortable,
              defaultValue: field.defaultValue as
                Prisma.InputJsonValue | undefined,
              validation: field.validation as Prisma.InputJsonValue | undefined,
              presentation: field.presentation as
                Prisma.InputJsonValue | undefined,
              order: SYSTEM_FIELDS.length + index,
            })),
          ],
        });
        if (application.accessMode === ApplicationAccessMode.RBAC)
          await tx.applicationPermission.createMany({
            data: ['View', 'Create', 'Update', 'Delete', 'Export'].map(
              (action) => ({
                applicationId,
                code: `${created.key}.${action}`,
                name: `${created.pluralName} ${action}`,
                description: `${action} access for the ${created.pluralName} model.`,
                isSystem: true,
              }),
            ),
            skipDuplicates: true,
          });
        await this.support.changed(tx, {
          actorId: actor.id,
          applicationId,
          workspaceId: application.workspaceId,
          action: 'CREATED',
          resource: 'DataModel',
          resourceId: created.id,
          payload: { modelId: created.id, key: created.key },
        });
        return created;
      });
      return this.getWithMessage(
        lang,
        actor,
        applicationId,
        model.id,
        'data.model.created',
      );
    } catch (error) {
      this.unique(error, 'MODEL_KEY_TAKEN');
    }
  }

  async update(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    modelId: string,
    dto: UpdateModelDto,
  ) {
    const { application } = await this.support.write(actor, applicationId);
    const { version, ...changes } = dto;
    const model = await this.prisma.$transaction(async (tx) => {
      await this.plans.assertSchemaMutable(tx, applicationId, [modelId]);
      const updated = await tx.dataModel.updateMany({
        where: { id: modelId, applicationId, version, deletedAt: null },
        data: { ...changes, version: { increment: 1 } },
      });
      if (!updated.count)
        throw new ConflictException({
          code: 'MODEL_VERSION_CONFLICT',
          message: 'Model was changed by another request.',
        });
      await this.support.changed(tx, {
        actorId: actor.id,
        applicationId,
        workspaceId: application.workspaceId,
        action: 'UPDATED',
        resource: 'DataModel',
        resourceId: modelId,
        payload: changes,
      });
      return tx.dataModel.findUniqueOrThrow({ where: { id: modelId } });
    });
    return this.getWithMessage(
      lang,
      actor,
      applicationId,
      model.id,
      'data.model.updated',
    );
  }

  async remove(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    modelId: string,
    dto: ConfirmSchemaDeletionDto,
  ) {
    const { application } = await this.support.write(actor, applicationId);
    await this.prisma.$transaction(async (tx) => {
      await this.plans.assertSchemaMutable(tx, applicationId, [modelId]);
      const impact = await this.impact.verifyModel(
        tx,
        applicationId,
        modelId,
        dto,
      );
      const model = await tx.dataModel.findUniqueOrThrow({
        where: { id: modelId },
        select: { key: true },
      });
      await tx.dataModel.update({
        where: { id: modelId },
        data: { deletedAt: new Date() },
      });
      if (application.accessMode === ApplicationAccessMode.RBAC)
        await tx.applicationPermission.updateMany({
          where: { applicationId, code: { startsWith: `${model.key}.` } },
          data: { isActive: false, version: { increment: 1 } },
        });
      await this.support.changed(tx, {
        actorId: actor.id,
        applicationId,
        workspaceId: application.workspaceId,
        action: 'DELETED',
        resource: 'DataModel',
        resourceId: modelId,
        payload: { modelId, impact },
      });
    });
    return this.support.response(lang, 'data.model.deleted', { id: modelId });
  }

  private async getWithMessage(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    modelId: string,
    messageKey: Parameters<SchemaSupportService['response']>[1],
  ) {
    await this.support.read(actor, applicationId);
    const model = await this.prisma.dataModel.findUnique({
      where: { id: modelId },
      include: { fields: { orderBy: [{ order: 'asc' }, { id: 'asc' }] } },
    });
    return this.support.response(lang, messageKey, { model });
  }

  private unique(error: unknown, code: string): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    )
      throw new ConflictException({
        code,
        message: 'Model or field key is already used.',
      });
    throw error;
  }
}
