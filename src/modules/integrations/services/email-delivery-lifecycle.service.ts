import { Injectable } from '@nestjs/common';
import {
  EmailDeliveryProvider,
  EmailDeliveryStatus,
  Prisma,
} from '@prisma/client';

interface StoredDeliveryEvent {
  id: string;
  eventType: string;
  status: EmailDeliveryStatus | null;
  occurredAt: Date;
}

const ALLOWED_PREVIOUS_STATUSES: Readonly<
  Partial<Record<EmailDeliveryStatus, readonly EmailDeliveryStatus[]>>
> = {
  [EmailDeliveryStatus.SENT]: [
    EmailDeliveryStatus.PENDING,
    EmailDeliveryStatus.DISPATCHING,
    EmailDeliveryStatus.UNCERTAIN,
    EmailDeliveryStatus.ACCEPTED,
  ],
  [EmailDeliveryStatus.DELAYED]: [
    EmailDeliveryStatus.PENDING,
    EmailDeliveryStatus.DISPATCHING,
    EmailDeliveryStatus.UNCERTAIN,
    EmailDeliveryStatus.ACCEPTED,
    EmailDeliveryStatus.SENT,
  ],
  [EmailDeliveryStatus.DELIVERED]: [
    EmailDeliveryStatus.PENDING,
    EmailDeliveryStatus.DISPATCHING,
    EmailDeliveryStatus.UNCERTAIN,
    EmailDeliveryStatus.ACCEPTED,
    EmailDeliveryStatus.SENT,
    EmailDeliveryStatus.DELAYED,
  ],
  [EmailDeliveryStatus.BOUNCED]: [
    EmailDeliveryStatus.PENDING,
    EmailDeliveryStatus.DISPATCHING,
    EmailDeliveryStatus.UNCERTAIN,
    EmailDeliveryStatus.ACCEPTED,
    EmailDeliveryStatus.SENT,
    EmailDeliveryStatus.DELAYED,
  ],
  [EmailDeliveryStatus.COMPLAINED]: [
    EmailDeliveryStatus.PENDING,
    EmailDeliveryStatus.DISPATCHING,
    EmailDeliveryStatus.UNCERTAIN,
    EmailDeliveryStatus.ACCEPTED,
    EmailDeliveryStatus.SENT,
    EmailDeliveryStatus.DELAYED,
    EmailDeliveryStatus.DELIVERED,
  ],
  [EmailDeliveryStatus.SUPPRESSED]: [
    EmailDeliveryStatus.PENDING,
    EmailDeliveryStatus.DISPATCHING,
    EmailDeliveryStatus.UNCERTAIN,
    EmailDeliveryStatus.ACCEPTED,
    EmailDeliveryStatus.SENT,
    EmailDeliveryStatus.DELAYED,
  ],
  [EmailDeliveryStatus.FAILED]: [
    EmailDeliveryStatus.PENDING,
    EmailDeliveryStatus.DISPATCHING,
    EmailDeliveryStatus.UNCERTAIN,
    EmailDeliveryStatus.ACCEPTED,
    EmailDeliveryStatus.SENT,
    EmailDeliveryStatus.DELAYED,
  ],
};

/**
 * Owns monotonic provider lifecycle transitions. Callers must run every method
 * inside the same Prisma transaction that stores or binds the provider event.
 */
@Injectable()
export class EmailDeliveryLifecycleService {
  /**
   * Serializes webhook ingestion and provider-message binding across processes.
   * The opaque provider id is not logged or copied to application metadata.
   */
  async lockProviderMessage(
    tx: Prisma.TransactionClient,
    provider: EmailDeliveryProvider,
    providerMessageId: string,
  ): Promise<void> {
    const lockKey = `email-delivery:${provider}:${providerMessageId}`;
    // pg_advisory_xact_lock returns PostgreSQL `void`, which Prisma's pg
    // adapter cannot deserialize through $queryRaw. $executeRaw preserves the
    // transaction-scoped blocking semantics without decoding that value.
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`,
    );
  }

  async processStoredEvent(
    tx: Prisma.TransactionClient,
    input: {
      deliveryId: string;
      provider: EmailDeliveryProvider;
      event: StoredDeliveryEvent;
      processedAt?: Date;
    },
  ): Promise<boolean> {
    const claimed = await tx.emailDeliveryEvent.updateMany({
      where: {
        id: input.event.id,
        processedAt: null,
      },
      data: {
        deliveryId: input.deliveryId,
        processedAt: input.processedAt ?? new Date(),
      },
    });
    if (claimed.count !== 1 || !input.event.status) return false;

    return this.applyStatus(
      tx,
      input.deliveryId,
      input.provider,
      input.event.status,
      input.event.eventType,
      input.event.occurredAt,
    );
  }

  /** Caller must hold lockProviderMessage for this provider message id. */
  async reconcileUnprocessedEvents(
    tx: Prisma.TransactionClient,
    input: {
      deliveryId: string;
      provider: EmailDeliveryProvider;
      providerMessageId: string;
    },
  ): Promise<number> {
    const events = await tx.emailDeliveryEvent.findMany({
      where: {
        provider: input.provider,
        providerMessageId: input.providerMessageId,
        processedAt: null,
      },
      select: {
        id: true,
        eventType: true,
        status: true,
        occurredAt: true,
      },
      orderBy: [{ occurredAt: 'asc' }, { receivedAt: 'asc' }, { id: 'asc' }],
    });

    let applied = 0;
    const processedAt = new Date();
    for (const event of events) {
      if (
        await this.processStoredEvent(tx, {
          deliveryId: input.deliveryId,
          provider: input.provider,
          event,
          processedAt,
        })
      )
        applied += 1;
    }
    return applied;
  }

  private async applyStatus(
    tx: Prisma.TransactionClient,
    deliveryId: string,
    provider: EmailDeliveryProvider,
    status: EmailDeliveryStatus,
    eventType: string,
    occurredAt: Date,
  ): Promise<boolean> {
    const allowedPreviousStatuses = ALLOWED_PREVIOUS_STATUSES[status];
    if (!allowedPreviousStatuses?.length) return false;

    const updated = await tx.emailDelivery.updateMany({
      where: {
        id: deliveryId,
        provider,
        status: { in: [...allowedPreviousStatuses] },
        OR: [
          { lifecycleOccurredAt: null },
          { lifecycleOccurredAt: { lte: occurredAt } },
        ],
      },
      data: {
        status,
        lifecycleOccurredAt: occurredAt,
        leaseToken: null,
        leaseExpiresAt: null,
        ...this.statusTimestamp(status, occurredAt),
      },
    });
    if (updated.count !== 1) return false;

    await tx.outboxEvent.create({
      data: {
        eventType: 'email.delivery.updated.v1',
        aggregateType: 'EmailDelivery',
        aggregateId: deliveryId,
        payload: {
          deliveryId,
          provider,
          status,
          sourceEventType: eventType,
          occurredAt: occurredAt.toISOString(),
        },
      },
    });
    return true;
  }

  private statusTimestamp(
    status: EmailDeliveryStatus,
    occurredAt: Date,
  ): Prisma.EmailDeliveryUpdateManyMutationInput {
    switch (status) {
      case EmailDeliveryStatus.SENT:
        return { sentAt: occurredAt };
      case EmailDeliveryStatus.DELAYED:
        return { delayedAt: occurredAt };
      case EmailDeliveryStatus.DELIVERED:
        return { deliveredAt: occurredAt };
      case EmailDeliveryStatus.BOUNCED:
        return { bouncedAt: occurredAt };
      case EmailDeliveryStatus.COMPLAINED:
        return { complainedAt: occurredAt };
      case EmailDeliveryStatus.SUPPRESSED:
        return { suppressedAt: occurredAt };
      case EmailDeliveryStatus.FAILED:
        return { failedAt: occurredAt };
      default:
        return {};
    }
  }
}
