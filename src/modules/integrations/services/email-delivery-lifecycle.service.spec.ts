/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { EmailDeliveryProvider, EmailDeliveryStatus } from '@prisma/client';
import { EmailDeliveryLifecycleService } from '@/modules/integrations/services/email-delivery-lifecycle.service';

describe('EmailDeliveryLifecycleService', () => {
  const service = new EmailDeliveryLifecycleService();

  it('applies a provider event, clears any lease and emits its outbox atomically', async () => {
    const tx = transactionClient();
    const occurredAt = new Date('2026-10-18T10:15:30.000Z');

    await expect(
      service.processStoredEvent(tx as never, {
        deliveryId: 'delivery-1',
        provider: EmailDeliveryProvider.RESEND,
        event: {
          id: 'event-1',
          eventType: 'email.delivered',
          status: EmailDeliveryStatus.DELIVERED,
          occurredAt,
        },
      }),
    ).resolves.toBe(true);

    expect(tx.emailDeliveryEvent.updateMany).toHaveBeenCalledWith({
      where: { id: 'event-1', processedAt: null },
      data: {
        deliveryId: 'delivery-1',
        processedAt: expect.any(Date),
      },
    });
    expect(tx.emailDelivery.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'delivery-1',
        provider: EmailDeliveryProvider.RESEND,
        status: {
          in: [
            EmailDeliveryStatus.PENDING,
            EmailDeliveryStatus.DISPATCHING,
            EmailDeliveryStatus.UNCERTAIN,
            EmailDeliveryStatus.ACCEPTED,
            EmailDeliveryStatus.SENT,
            EmailDeliveryStatus.DELAYED,
          ],
        },
        OR: [
          { lifecycleOccurredAt: null },
          { lifecycleOccurredAt: { lte: occurredAt } },
        ],
      },
      data: {
        status: EmailDeliveryStatus.DELIVERED,
        lifecycleOccurredAt: occurredAt,
        leaseToken: null,
        leaseExpiresAt: null,
        deliveredAt: occurredAt,
      },
    });
    expect(tx.outboxEvent.create).toHaveBeenCalledWith({
      data: {
        eventType: 'email.delivery.updated.v1',
        aggregateType: 'EmailDelivery',
        aggregateId: 'delivery-1',
        payload: {
          deliveryId: 'delivery-1',
          provider: EmailDeliveryProvider.RESEND,
          status: EmailDeliveryStatus.DELIVERED,
          sourceEventType: 'email.delivered',
          occurredAt: occurredAt.toISOString(),
        },
      },
    });
  });

  it('marks a late event processed without regressing a terminal status', async () => {
    const tx = transactionClient();
    tx.emailDelivery.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(
      service.processStoredEvent(tx as never, {
        deliveryId: 'delivery-terminal',
        provider: EmailDeliveryProvider.RESEND,
        event: {
          id: 'event-late',
          eventType: 'email.delivered',
          status: EmailDeliveryStatus.DELIVERED,
          occurredAt: new Date('2026-10-18T09:00:00.000Z'),
        },
      }),
    ).resolves.toBe(false);

    expect(tx.emailDeliveryEvent.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.outboxEvent.create).not.toHaveBeenCalled();
  });

  it('uses event-time CAS so an older event cannot overwrite a newer lifecycle', async () => {
    const tx = transactionClient();
    const older = new Date('2026-10-18T09:00:00.000Z');
    tx.emailDelivery.updateMany.mockResolvedValueOnce({ count: 0 });

    await service.processStoredEvent(tx as never, {
      deliveryId: 'delivery-1',
      provider: EmailDeliveryProvider.RESEND,
      event: {
        id: 'event-older',
        eventType: 'email.bounced',
        status: EmailDeliveryStatus.BOUNCED,
        occurredAt: older,
      },
    });

    expect(tx.emailDelivery.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { lifecycleOccurredAt: null },
            { lifecycleOccurredAt: { lte: older } },
          ],
        }),
      }),
    );
  });

  it.each([EmailDeliveryStatus.DISPATCHING, EmailDeliveryStatus.UNCERTAIN])(
    'allows a provider lifecycle event to resolve %s',
    async (status) => {
      const tx = transactionClient();
      const occurredAt = new Date('2026-10-18T11:00:00.000Z');

      await expect(
        service.processStoredEvent(tx as never, {
          deliveryId: 'delivery-uncertain',
          provider: EmailDeliveryProvider.RESEND,
          event: {
            id: `event-${status.toLowerCase()}`,
            eventType: 'email.delivered',
            status: EmailDeliveryStatus.DELIVERED,
            occurredAt,
          },
        }),
      ).resolves.toBe(true);

      expect(tx.emailDelivery.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: expect.objectContaining({
              in: expect.arrayContaining([status]),
            }),
          }),
        }),
      );
    },
  );

  it('reconciles unresolved early webhooks in deterministic event-time order', async () => {
    const tx = transactionClient();
    const sentAt = new Date('2026-10-18T10:00:00.000Z');
    const deliveredAt = new Date('2026-10-18T10:01:00.000Z');
    tx.emailDeliveryEvent.findMany.mockResolvedValueOnce([
      {
        id: 'event-sent',
        eventType: 'email.sent',
        status: EmailDeliveryStatus.SENT,
        occurredAt: sentAt,
      },
      {
        id: 'event-delivered',
        eventType: 'email.delivered',
        status: EmailDeliveryStatus.DELIVERED,
        occurredAt: deliveredAt,
      },
    ]);

    await expect(
      service.reconcileUnprocessedEvents(tx as never, {
        deliveryId: 'delivery-1',
        provider: EmailDeliveryProvider.RESEND,
        providerMessageId: 'resend-message-1',
      }),
    ).resolves.toBe(2);

    expect(tx.emailDeliveryEvent.findMany).toHaveBeenCalledWith({
      where: {
        provider: EmailDeliveryProvider.RESEND,
        providerMessageId: 'resend-message-1',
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
    expect(tx.emailDeliveryEvent.updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: 'event-sent', processedAt: null },
      data: {
        deliveryId: 'delivery-1',
        processedAt: expect.any(Date),
      },
    });
    expect(tx.emailDeliveryEvent.updateMany).toHaveBeenNthCalledWith(2, {
      where: { id: 'event-delivered', processedAt: null },
      data: {
        deliveryId: 'delivery-1',
        processedAt: expect.any(Date),
      },
    });
    expect(tx.outboxEvent.create).toHaveBeenCalledTimes(2);
  });

  it('uses a transaction advisory lock for message binding races', async () => {
    const tx = transactionClient();
    await service.lockProviderMessage(
      tx as never,
      EmailDeliveryProvider.RESEND,
      'resend-message-1',
    );
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
  });
});

function transactionClient() {
  return {
    emailDeliveryEvent: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    emailDelivery: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    outboxEvent: {
      create: jest.fn().mockResolvedValue({ id: 'outbox-1' }),
    },
    $executeRaw: jest.fn().mockResolvedValue(1),
  };
}
