import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { RequestContextService } from '@/common/interfaces/request-context.service';

@Injectable()
export class ApplicationMutationService {
  constructor(private readonly context: RequestContextService) {}

  async touchDraft(
    tx: Prisma.TransactionClient,
    applicationId: string,
    actorId: string,
  ) {
    await tx.application.update({
      where: { id: applicationId },
      data: { version: { increment: 1 } },
    });
    return tx.applicationDraft.update({
      where: { applicationId },
      data: {
        revision: { increment: 1 },
        updatedBy: actorId,
        lastValidation: Prisma.JsonNull,
        lastValidatedAt: null,
        lastValidationValid: null,
      },
    });
  }

  audit(
    tx: Prisma.TransactionClient,
    input: {
      actorId: string;
      workspaceId: string;
      applicationId?: string;
      action: string;
      resource: string;
      resourceId: string;
      oldValue?: Prisma.InputJsonValue;
      newValue?: Prisma.InputJsonValue;
    },
  ) {
    return tx.auditLog.create({
      data: {
        userId: input.actorId,
        workspaceId: input.workspaceId,
        applicationId:
          input.applicationId ?? this.context.get()?.applicationId ?? null,
        action: input.action,
        resource: input.resource,
        resourceId: input.resourceId,
        oldValue: input.oldValue,
        newValue: input.newValue,
        ipAddress: this.context.get()?.ip,
        status: 'SUCCESS',
      },
    });
  }

  event(
    tx: Prisma.TransactionClient,
    eventType: string,
    aggregateType: string,
    aggregateId: string,
    payload: Prisma.InputJsonValue,
  ) {
    return tx.outboxEvent.create({
      data: { eventType, aggregateType, aggregateId, payload },
    });
  }
}
