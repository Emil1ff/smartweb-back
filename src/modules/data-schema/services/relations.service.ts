import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { Prisma, RelationDeleteBehavior } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  CreateRelationDto,
  UpdateRelationDto,
} from '@/modules/data-schema/dto/data-schema.dto';
import { SchemaSupportService } from '@/modules/data-schema/services/schema-support.service';

@Injectable()
export class RelationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: SchemaSupportService,
  ) {}

  async list(lang: string, actor: AuthenticatedUser, applicationId: string) {
    await this.support.read(actor, applicationId);
    const relations = await this.prisma.dataRelation.findMany({
      where: { applicationId, deletedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: {
        sourceModel: { select: { id: true, key: true, name: true } },
        targetModel: { select: { id: true, key: true, name: true } },
      },
    });
    return this.support.response(lang, 'data.relations.retrieved', {
      relations,
    });
  }

  async create(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: CreateRelationDto,
  ) {
    const { application } = await this.support.write(actor, applicationId);
    this.cascade(dto.onDelete, dto.confirmCascade);
    const models = await this.prisma.dataModel.findMany({
      where: {
        applicationId,
        deletedAt: null,
        id: { in: [dto.sourceModelId, dto.targetModelId] },
      },
      select: { id: true },
    });
    const required = new Set([dto.sourceModelId, dto.targetModelId]);
    if (models.length !== required.size)
      throw new BadRequestException({
        code: 'RELATION_MODEL_SCOPE_INVALID',
        message: 'Both models must belong to the same active application.',
      });
    try {
      const relation = await this.prisma.$transaction(async (tx) => {
        const created = await tx.dataRelation.create({
          data: {
            applicationId,
            sourceModelId: dto.sourceModelId,
            targetModelId: dto.targetModelId,
            name: dto.name.trim(),
            sourceKey: dto.sourceKey,
            targetKey: dto.targetKey,
            type: dto.type,
            onDelete: dto.onDelete,
            required: dto.required,
          },
        });
        await tx.dataModel.updateMany({
          where: { id: { in: [...required] } },
          data: { version: { increment: 1 } },
        });
        await this.support.changed(tx, {
          actorId: actor.id,
          applicationId,
          workspaceId: application.workspaceId,
          action: 'CREATED',
          resource: 'DataRelation',
          resourceId: created.id,
          payload: {
            relationId: created.id,
            sourceModelId: dto.sourceModelId,
            targetModelId: dto.targetModelId,
          },
        });
        return created;
      });
      return this.support.response(lang, 'data.relation.created', { relation });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException({
          code: 'RELATION_KEY_TAKEN',
          message: 'Relation source key is already used in this application.',
        });
      throw error;
    }
  }

  async update(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    relationId: string,
    dto: UpdateRelationDto,
  ) {
    const { application } = await this.support.write(actor, applicationId);
    if (dto.onDelete) this.cascade(dto.onDelete, dto.confirmCascade);
    const changes = {
      ...(dto.name !== undefined ? { name: dto.name } : {}),
      ...(dto.onDelete !== undefined ? { onDelete: dto.onDelete } : {}),
      ...(dto.required !== undefined ? { required: dto.required } : {}),
    };
    const relation = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.dataRelation.updateMany({
        where: {
          id: relationId,
          applicationId,
          version: dto.version,
          deletedAt: null,
        },
        data: { ...changes, version: { increment: 1 } },
      });
      if (!updated.count)
        throw new ConflictException({
          code: 'RELATION_VERSION_CONFLICT',
          message: 'Relation was changed by another request.',
        });
      await this.support.changed(tx, {
        actorId: actor.id,
        applicationId,
        workspaceId: application.workspaceId,
        action: 'UPDATED',
        resource: 'DataRelation',
        resourceId: relationId,
        payload: { relationId },
      });
      return tx.dataRelation.findUniqueOrThrow({ where: { id: relationId } });
    });
    return this.support.response(lang, 'data.relation.updated', { relation });
  }

  async remove(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    relationId: string,
  ) {
    const { application } = await this.support.write(actor, applicationId);
    const relation = await this.prisma.dataRelation.findFirst({
      where: { id: relationId, applicationId, deletedAt: null },
    });
    if (!relation) this.support.notFound('relation');
    await this.prisma.$transaction(async (tx) => {
      await tx.dataRelation.update({
        where: { id: relationId },
        data: { deletedAt: new Date(), version: { increment: 1 } },
      });
      await this.support.changed(tx, {
        actorId: actor.id,
        applicationId,
        workspaceId: application.workspaceId,
        action: 'DELETED',
        resource: 'DataRelation',
        resourceId: relationId,
        payload: { relationId },
      });
    });
    return this.support.response(lang, 'data.relation.deleted', {
      id: relationId,
    });
  }

  private cascade(onDelete: RelationDeleteBehavior, confirmed: boolean) {
    if (onDelete === RelationDeleteBehavior.CASCADE && !confirmed)
      throw new BadRequestException({
        code: 'CASCADE_CONFIRMATION_REQUIRED',
        message: 'CASCADE relation requires explicit confirmation.',
      });
  }
}
