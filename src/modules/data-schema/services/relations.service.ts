import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { Prisma, RelationDeleteBehavior } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  ConfirmSchemaDeletionDto,
  CreateRelationDto,
  UpdateRelationDto,
} from '@/modules/data-schema/dto/data-schema.dto';
import { SchemaSupportService } from '@/modules/data-schema/services/schema-support.service';
import { SchemaImpactService } from '@/modules/data-schema/services/schema-impact.service';
import { SchemaChangePlansService } from '@/modules/data-schema/services/schema-change-plans.service';

@Injectable()
export class RelationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: SchemaSupportService,
    private readonly impact: SchemaImpactService,
    private readonly plans: SchemaChangePlansService,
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
    await this.support.write(actor, applicationId);
    this.cascade(dto.onDelete, dto.confirmCascade);
    if (dto.sourceModelId === dto.targetModelId)
      throw new BadRequestException({
        code: 'RELATION_SELF_REFERENCE_NOT_ALLOWED',
        message: 'A relation must connect two different models.',
      });
    const required = new Set([dto.sourceModelId, dto.targetModelId]);
    try {
      const relation = await this.prisma.$transaction(async (tx) => {
        await this.plans.assertSchemaMutable(tx, applicationId, [...required]);
        const application = await tx.application.findUniqueOrThrow({
          where: { id: applicationId },
          select: { publishedVersion: true, workspaceId: true },
        });
        const models = await tx.dataModel.findMany({
          where: {
            applicationId,
            deletedAt: null,
            id: { in: [...required] },
          },
          select: { id: true },
        });
        if (models.length !== required.size)
          throw new BadRequestException({
            code: 'RELATION_MODEL_SCOPE_INVALID',
            message: 'Both models must belong to the same active application.',
          });
        if (dto.required) {
          const activeSchema = await this.plans.activeReleaseSchema(
            tx,
            applicationId,
            application.publishedVersion,
          );
          const endpointWasPublished = Boolean(
            activeSchema?.models.some(({ id }) => required.has(id)),
          );
          const record = await tx.applicationRecord.findFirst({
            where: {
              applicationId,
              modelId: { in: [...required] },
              deletedAt: null,
            },
            select: { id: true },
          });
          if (endpointWasPublished || record)
            throw new ConflictException({
              code: 'SCHEMA_CHANGE_KIND_UNSUPPORTED',
              message:
                'Required relation migrations for published or populated models need a dedicated relation migration plan.',
            });
        }
        const pairKey = [dto.sourceModelId, dto.targetModelId].sort().join(':');
        await tx.$executeRaw`
          SELECT pg_advisory_xact_lock(
            hashtextextended(${`${applicationId}:${pairKey}`}, 0)
          )
        `;
        const keyScopes = [
          `${applicationId}:schema-key:${dto.sourceModelId}:${dto.sourceKey}`,
          `${applicationId}:schema-key:${dto.targetModelId}:${dto.targetKey}`,
        ].sort();
        for (const keyScope of keyScopes)
          await tx.$executeRaw`
            SELECT pg_advisory_xact_lock(hashtextextended(${keyScope}, 0))
          `;
        const existingPair = await tx.dataRelation.findFirst({
          where: {
            applicationId,
            deletedAt: null,
            OR: [
              {
                sourceModelId: dto.sourceModelId,
                targetModelId: dto.targetModelId,
              },
              {
                sourceModelId: dto.targetModelId,
                targetModelId: dto.sourceModelId,
              },
            ],
          },
          select: { id: true },
        });
        if (existingPair)
          throw new ConflictException({
            code: 'RELATION_PAIR_TAKEN',
            message:
              'Only one active relation is allowed between the same two models.',
          });
        const fieldCollision = await tx.dataField.findFirst({
          where: {
            isDeprecated: false,
            OR: [
              { modelId: dto.sourceModelId, key: dto.sourceKey },
              { modelId: dto.targetModelId, key: dto.targetKey },
            ],
          },
          select: { key: true, modelId: true },
        });
        if (fieldCollision)
          throw new ConflictException({
            code: 'SCHEMA_KEY_RESERVED_BY_FIELD',
            message:
              'A relation key collides with an ordinary field. Remove or rename that field before creating the relation.',
          });
        const relationKeyCollision = await tx.dataRelation.findFirst({
          where: {
            applicationId,
            deletedAt: null,
            OR: [
              {
                sourceModelId: dto.sourceModelId,
                sourceKey: dto.sourceKey,
              },
              {
                targetModelId: dto.sourceModelId,
                targetKey: dto.sourceKey,
              },
              {
                sourceModelId: dto.targetModelId,
                sourceKey: dto.targetKey,
              },
              {
                targetModelId: dto.targetModelId,
                targetKey: dto.targetKey,
              },
            ],
          },
          select: { id: true },
        });
        if (relationKeyCollision)
          throw new ConflictException({
            code: 'RELATION_KEY_TAKEN',
            message:
              'A relation key is already used by the same model. Choose another relation key.',
          });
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
          message: 'A relation key is already used by the same model.',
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
    await this.support.write(actor, applicationId);
    if (dto.onDelete) this.cascade(dto.onDelete, dto.confirmCascade);
    const changes = {
      ...(dto.name !== undefined ? { name: dto.name } : {}),
      ...(dto.onDelete !== undefined ? { onDelete: dto.onDelete } : {}),
      ...(dto.required !== undefined ? { required: dto.required } : {}),
    };
    const relation = await this.prisma.$transaction(async (tx) => {
      const identity = await tx.dataRelation.findFirst({
        where: { id: relationId, applicationId, deletedAt: null },
        select: { sourceModelId: true, targetModelId: true },
      });
      if (!identity) this.support.notFound('relation');
      await this.plans.assertSchemaMutable(tx, applicationId, [
        identity.sourceModelId,
        identity.targetModelId,
      ]);
      const current = await tx.dataRelation.findFirst({
        where: { id: relationId, applicationId, deletedAt: null },
        select: {
          required: true,
          onDelete: true,
          sourceModelId: true,
          targetModelId: true,
        },
      });
      if (!current) this.support.notFound('relation');
      const application = await tx.application.findUniqueOrThrow({
        where: { id: applicationId },
        select: { publishedVersion: true, workspaceId: true },
      });
      const changesConstraints =
        (dto.required !== undefined && dto.required !== current.required) ||
        (dto.onDelete !== undefined && dto.onDelete !== current.onDelete);
      const requiredStrengthening =
        dto.required === true && current.required === false;
      const onDeleteChanged =
        dto.onDelete !== undefined && dto.onDelete !== current.onDelete;
      const activeSchema = changesConstraints
        ? await this.plans.activeReleaseSchema(
            tx,
            applicationId,
            application.publishedVersion,
          )
        : null;
      const relationWasPublished = Boolean(
        activeSchema?.relations.some(({ id }) => id === relationId),
      );
      const endpointWasPublished = Boolean(
        activeSchema?.models.some(
          ({ id }) =>
            id === current.sourceModelId || id === current.targetModelId,
        ),
      );
      if (
        changesConstraints &&
        (relationWasPublished ||
          (requiredStrengthening && endpointWasPublished))
      )
        throw new ConflictException({
          code: 'SCHEMA_CHANGE_KIND_UNSUPPORTED',
          message:
            'Required/on-delete changes for a published relation need a dedicated relation migration plan.',
        });
      if (changesConstraints) {
        const [record, edge] = await Promise.all([
          requiredStrengthening
            ? tx.applicationRecord.findFirst({
                where: {
                  applicationId,
                  modelId: {
                    in: [current.sourceModelId, current.targetModelId],
                  },
                  deletedAt: null,
                },
                select: { id: true },
              })
            : Promise.resolve(null),
          onDeleteChanged
            ? tx.recordRelation.findFirst({
                where: { applicationId, relationId },
                select: { id: true },
              })
            : Promise.resolve(null),
        ]);
        if (record || edge)
          throw new ConflictException({
            code: 'SCHEMA_CHANGE_KIND_UNSUPPORTED',
            message:
              'Required/on-delete changes for a populated relation need a dedicated relation migration plan.',
          });
      }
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
    dto: ConfirmSchemaDeletionDto,
  ) {
    const { application } = await this.support.write(actor, applicationId);
    await this.prisma.$transaction(async (tx) => {
      const relation = await tx.dataRelation.findFirst({
        where: { id: relationId, applicationId, deletedAt: null },
        select: { sourceModelId: true, targetModelId: true },
      });
      if (!relation) this.support.notFound('relation');
      await this.plans.assertSchemaMutable(tx, applicationId, [
        relation.sourceModelId,
        relation.targetModelId,
      ]);
      const impact = await this.impact.verifyRelation(
        tx,
        applicationId,
        relationId,
        dto,
      );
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
        payload: { relationId, impact },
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
