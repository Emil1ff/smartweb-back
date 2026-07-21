/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import type { OutboxEvent } from '@prisma/client';
import { OutboxLivePublisherService } from '@/modules/live/outbox-live-publisher.service';

function event(overrides: Partial<OutboxEvent> = {}): OutboxEvent {
  return {
    id: '00000000-0000-0000-0000-000000000001',
    eventType: 'test.event.v1',
    aggregateType: 'Test',
    aggregateId: 'aggregate-1',
    payload: {},
    occurredAt: new Date('2026-01-01T00:00:00.000Z'),
    publishedAt: null,
    availableAt: new Date('2026-01-01T00:00:00.000Z'),
    lockedAt: new Date('2026-01-01T00:00:01.000Z'),
    lockedBy: 'test',
    deadLetteredAt: null,
    attempts: 0,
    lastError: null,
    ...overrides,
  };
}

describe('OutboxLivePublisherService', () => {
  const config = (maxAttempts = 8) => ({
    get: jest.fn((key: string, fallback: unknown) =>
      key === 'OUTBOX_MAX_ATTEMPTS' ? maxAttempts : fallback,
    ),
  });

  it('claims, publishes and acknowledges an event', async () => {
    const current = event();
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([current]),
      outboxEvent: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const gateway = { publish: jest.fn().mockReturnValue(true) };
    const service = new OutboxLivePublisherService(
      prisma as never,
      gateway as never,
      config() as never,
    );

    await expect(service.drainOnce()).resolves.toBe(1);
    expect(gateway.publish).toHaveBeenCalledWith(current);
    expect(prisma.outboxEvent.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: current.id, publishedAt: null }),
        data: expect.objectContaining({ publishedAt: expect.any(Date) }),
      }),
    );
  });

  it('allows only one drain in the same instance at a time', async () => {
    let release!: (events: OutboxEvent[]) => void;
    const claimed = new Promise<OutboxEvent[]>(
      (resolve) => (release = resolve),
    );
    const prisma = {
      $queryRaw: jest.fn().mockReturnValue(claimed),
      outboxEvent: { updateMany: jest.fn() },
    };
    const service = new OutboxLivePublisherService(
      prisma as never,
      { publish: jest.fn() } as never,
      config() as never,
    );

    const first = service.drainOnce();
    await expect(service.drainOnce()).resolves.toBe(0);
    release([]);
    await expect(first).resolves.toBe(0);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('dead-letters an event after the configured final failure', async () => {
    const current = event();
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([current]),
      outboxEvent: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const service = new OutboxLivePublisherService(
      prisma as never,
      {
        publish: jest.fn(() => {
          throw new Error('socket publish failed');
        }),
      } as never,
      config(1) as never,
    );

    await expect(service.drainOnce()).resolves.toBe(1);
    expect(prisma.outboxEvent.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          attempts: 1,
          lastError: 'socket publish failed',
          deadLetteredAt: expect.any(Date),
        }),
      }),
    );
  });
});
