import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import {
  ApplicationRecordScope,
  DataRelationType,
  Prisma,
  RelationDeleteBehavior,
} from '@prisma/client';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationRuntimePolicyService } from '@/modules/application-access/policies/application-runtime-policy.service';
import type { RecordRelationInputDto } from '@/modules/records/dto/record.dto';
import { RecordAccessService } from '@/modules/records/services/record-access.service';

@Injectable()
export class RecordRelationService {
  constructor(
    private readonly runtime: ApplicationRuntimePolicyService,
    private readonly access: RecordAccessService,
  ) {}

  async replace(
    tx: Prisma.TransactionClient,
    input: {
      actor: AuthenticatedUser;
      applicationId: string;
      modelId: string;
      recordId: string;
      relations: RecordRelationInputDto[];
      scope: Awaited<ReturnType<ApplicationRuntimePolicyService['resolve']>>;
      requireComplete?: boolean;
    },
  ) {
    const duplicate = input.relations.find(
      ({ key }, index, all) =>
        all.findIndex((item) => item.key === key) !== index,
    );
    if (duplicate)
      this.invalid(
        'RELATION_INPUT_DUPLICATE',
        `Relation ${duplicate.key} is repeated.`,
      );
    if (input.requireComplete) {
      const required = await tx.dataRelation.findMany({
        where: {
          applicationId: input.applicationId,
          targetModelId: input.modelId,
          required: true,
          deletedAt: null,
        },
        select: { targetKey: true },
      });
      const supplied = new Map(
        input.relations.map(({ key, recordIds }) => [key, recordIds]),
      );
      const missing = required.find(
        ({ targetKey }) => !supplied.get(targetKey)?.length,
      );
      if (missing)
        this.invalid(
          'REQUIRED_RELATION_MISSING',
          `Relation ${missing.targetKey} requires a related record.`,
        );
    }
    for (const relationInput of input.relations) {
      const relation = await tx.dataRelation.findFirst({
        where: {
          applicationId: input.applicationId,
          deletedAt: null,
          OR: [
            { sourceModelId: input.modelId, sourceKey: relationInput.key },
            { targetModelId: input.modelId, targetKey: relationInput.key },
          ],
        },
        include: {
          sourceModel: { select: { key: true, ownershipMode: true } },
          targetModel: { select: { key: true, ownershipMode: true } },
        },
      });
      if (!relation)
        this.invalid(
          'RECORD_RELATION_NOT_FOUND',
          `Relation ${relationInput.key} is not defined for this model.`,
        );
      const currentIsSource = relation.sourceModelId === input.modelId;
      if (
        relation.type === DataRelationType.ONE_TO_ONE &&
        relationInput.recordIds.length > 1
      )
        this.invalid(
          'RELATION_CARDINALITY_VIOLATION',
          `${relationInput.key} accepts one record.`,
        );
      if (
        !currentIsSource &&
        relation.type === DataRelationType.ONE_TO_MANY &&
        relationInput.recordIds.length > 1
      )
        this.invalid(
          'RELATION_CARDINALITY_VIOLATION',
          `${relationInput.key} accepts one parent record.`,
        );
      const relatedModelId = currentIsSource
        ? relation.targetModelId
        : relation.sourceModelId;
      const uniqueIds = [...new Set(relationInput.recordIds)];
      if (relation.required && !currentIsSource && !uniqueIds.length)
        this.invalid(
          'REQUIRED_RELATION_MISSING',
          `Relation ${relationInput.key} requires a related record.`,
        );
      const relatedModel = currentIsSource
        ? relation.targetModel
        : relation.sourceModel;
      const relatedPermissionCode = `${relatedModel.key}.View`;
      this.runtime.assertPermission(input.scope, relatedPermissionCode);
      const relatedRecordScopes = (input.scope.recordScopes[
        relatedPermissionCode
      ] ?? []) as ApplicationRecordScope[];
      const related = await tx.applicationRecord.findMany({
        where: {
          applicationId: input.applicationId,
          modelId: relatedModelId,
          id: { in: uniqueIds },
          deletedAt: null,
          ...this.access.scope(
            input.actor,
            input.scope.isOwner ? 'APPLICATION_OWNER' : undefined,
            relatedModel.ownershipMode,
            relatedRecordScopes,
          ),
        },
        select: { id: true },
      });
      if (related.length !== uniqueIds.length)
        this.invalid(
          'RELATED_RECORD_SCOPE_INVALID',
          'One or more related records are missing or outside the model scope.',
        );
      await tx.recordRelation.deleteMany({
        where: {
          relationId: relation.id,
          ...(currentIsSource
            ? { sourceRecordId: input.recordId }
            : { targetRecordId: input.recordId }),
        },
      });
      try {
        await tx.recordRelation.createMany({
          data: uniqueIds.map((relatedId) => {
            const sourceRecordId = currentIsSource ? input.recordId : relatedId;
            const targetRecordId = currentIsSource ? relatedId : input.recordId;
            return {
              applicationId: input.applicationId,
              relationId: relation.id,
              sourceRecordId,
              targetRecordId,
              sourceUniqueKey:
                relation.type === DataRelationType.ONE_TO_ONE
                  ? sourceRecordId
                  : null,
              targetUniqueKey:
                relation.type !== DataRelationType.MANY_TO_MANY
                  ? targetRecordId
                  : null,
              createdBy: input.actor.id,
            };
          }),
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        )
          throw new ConflictException({
            code: 'RELATION_CARDINALITY_CONFLICT',
            message:
              'A related record is already linked at the allowed cardinality.',
          });
        throw error;
      }
    }
  }

  async deleteGraph(
    tx: Prisma.TransactionClient,
    applicationId: string,
    recordId: string,
    actorId: string,
  ) {
    const visited = new Set<string>();
    await this.deleteNode(tx, applicationId, recordId, actorId, visited);
    return [...visited];
  }

  private async deleteNode(
    tx: Prisma.TransactionClient,
    applicationId: string,
    recordId: string,
    actorId: string,
    visited: Set<string>,
  ) {
    if (visited.has(recordId)) return;
    if (visited.size >= 100)
      throw new ConflictException({
        code: 'CASCADE_LIMIT_EXCEEDED',
        message: 'Cascade exceeds the synchronous safety limit of 100 records.',
      });
    visited.add(recordId);
    const outgoing = await tx.recordRelation.findMany({
      where: { applicationId, sourceRecordId: recordId },
      include: { relation: true },
    });
    const restricted = outgoing.find(
      ({ relation }) => relation.onDelete === RelationDeleteBehavior.RESTRICT,
    );
    if (restricted)
      throw new ConflictException({
        code: 'RECORD_RELATION_RESTRICTED',
        message: 'Record is referenced by a RESTRICT relation.',
      });
    for (const edge of outgoing) {
      if (edge.relation.onDelete === RelationDeleteBehavior.CASCADE)
        await this.deleteNode(
          tx,
          applicationId,
          edge.targetRecordId,
          actorId,
          visited,
        );
    }
    await tx.recordRelation.deleteMany({
      where: {
        applicationId,
        OR: [{ sourceRecordId: recordId }, { targetRecordId: recordId }],
      },
    });
    await tx.recordIndexValue.deleteMany({ where: { recordId } });
    await tx.recordUniqueValue.deleteMany({ where: { recordId } });
    await tx.applicationRecord.updateMany({
      where: { id: recordId, applicationId, deletedAt: null },
      data: {
        deletedAt: new Date(),
        deletedBy: actorId,
        version: { increment: 1 },
      },
    });
  }

  private invalid(code: string, message: string): never {
    throw new BadRequestException({ code, message });
  }
}
