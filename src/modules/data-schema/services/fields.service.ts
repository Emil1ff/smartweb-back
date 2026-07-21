import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  CreateFieldDto,
  UpdateFieldDto,
} from '@/modules/data-schema/dto/data-schema.dto';
import { SchemaSupportService } from '@/modules/data-schema/services/schema-support.service';

@Injectable()
export class FieldsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: SchemaSupportService,
  ) {}

  async create(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    modelId: string,
    dto: CreateFieldDto,
  ) {
    const { application } = await this.support.write(actor, applicationId);
    await this.model(applicationId, modelId);
    try {
      const field = await this.prisma.$transaction(async (tx) => {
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
    await this.model(applicationId, modelId);
    const current = await this.field(modelId, fieldId);
    if (current.isSystem && (dto.required === false || dto.unique === false))
      throw new BadRequestException({
        code: 'SYSTEM_FIELD_INVARIANT',
        message: 'System field constraints cannot be weakened.',
      });
    const { version, ...changes } = dto;
    const field = await this.prisma.$transaction(async (tx) => {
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
  ) {
    const { application } = await this.support.write(actor, applicationId);
    await this.model(applicationId, modelId);
    const field = await this.field(modelId, fieldId);
    if (field.isSystem)
      throw new BadRequestException({
        code: 'SYSTEM_FIELD_DELETE_BLOCKED',
        message: 'System fields cannot be deleted.',
      });
    const componentCount = await this.prisma.builderComponent.count({
      where: {
        applicationId,
        deletedAt: null,
        page: { deletedAt: null },
        OR: [
          { binding: { path: ['field'], equals: field.key } },
          { binding: { path: ['fields'], array_contains: field.key } },
          { binding: { path: ['columns'], array_contains: field.key } },
        ],
      },
    });
    if (componentCount > 0)
      throw new ConflictException({
        code: 'FIELD_HAS_COMPONENT_BINDINGS',
        message: 'Remove active component bindings before deleting the field.',
      });
    await this.prisma.$transaction(async (tx) => {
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
        payload: { modelId, fieldId },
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
}
