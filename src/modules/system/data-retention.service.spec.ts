import { ConfigService } from '@nestjs/config';
import { PrismaService } from '@/database/prisma.service';
import { DataRetentionService } from '@/modules/system/data-retention.service';

describe('DataRetentionService lifecycle', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('does not start the delayed cleanup after module destruction', async () => {
    jest.useFakeTimers();
    const transaction = jest.fn();
    const prisma = {
      $transaction: transaction,
    } as unknown as PrismaService;
    const service = new DataRetentionService(prisma, new ConfigService());
    const runNow = jest.spyOn(service, 'runNow').mockResolvedValue({});

    service.onModuleInit();
    await service.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(10_000);

    expect(runNow).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('waits for in-flight cleanup and still rejects a concurrent run', async () => {
    let finishCleanup: (counts: Record<string, number>) => void = () =>
      undefined;
    const cleanup = new Promise<Record<string, number>>((resolve) => {
      finishCleanup = resolve;
    });
    const transaction = jest.fn(() => cleanup);
    const prisma = {
      $transaction: transaction,
    } as unknown as PrismaService;
    const service = new DataRetentionService(prisma, new ConfigService());

    const running = service.runNow();
    await expect(service.runNow()).resolves.toEqual({});

    let destroyed = false;
    const destroying = service.onModuleDestroy().then(() => {
      destroyed = true;
    });
    await Promise.resolve();
    expect(destroyed).toBe(false);

    finishCleanup({ expiredSessions: 1 });
    await expect(running).resolves.toEqual({ expiredSessions: 1 });
    await destroying;

    expect(destroyed).toBe(true);
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('applies independent, bounded-age cutoffs to email events and deliveries', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-10-18T12:00:00.000Z'));
    const emptyDelete = () => jest.fn().mockResolvedValue({ count: 0 });
    const emailDeliveryEventDelete = jest.fn().mockResolvedValue({ count: 3 });
    const emailDeliveryDelete = jest.fn().mockResolvedValue({ count: 2 });
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ acquired: true }]),
      emailVerificationToken: { deleteMany: emptyDelete() },
      passwordResetToken: { deleteMany: emptyDelete() },
      refreshToken: { deleteMany: emptyDelete() },
      session: { deleteMany: emptyDelete() },
      blacklistedToken: { deleteMany: emptyDelete() },
      previewToken: { deleteMany: emptyDelete() },
      workspaceInvitation: { deleteMany: emptyDelete() },
      applicationInvitation: { deleteMany: emptyDelete() },
      outboxEvent: { deleteMany: emptyDelete() },
      loginHistory: { deleteMany: emptyDelete() },
      auditLog: { deleteMany: emptyDelete() },
      fileAsset: { deleteMany: emptyDelete() },
      emailDeliveryEvent: { deleteMany: emailDeliveryEventDelete },
      emailDelivery: { deleteMany: emailDeliveryDelete },
    };
    const prisma = {
      $transaction: jest.fn(
        (callback: (transaction: typeof tx) => Promise<unknown>) =>
          callback(tx),
      ),
    } as unknown as PrismaService;
    const service = new DataRetentionService(
      prisma,
      new ConfigService({
        RETENTION_EMAIL_DELIVERY_DAYS: '30',
        RETENTION_EMAIL_EVENT_DAYS: '60',
      }),
    );

    await expect(service.runNow()).resolves.toMatchObject({
      emailDeliveryEvents: 3,
      emailDeliveries: 2,
    });
    expect(emailDeliveryEventDelete).toHaveBeenCalledWith({
      where: { receivedAt: { lt: new Date('2026-08-19T12:00:00.000Z') } },
    });
    expect(emailDeliveryDelete).toHaveBeenCalledWith({
      where: { updatedAt: { lt: new Date('2026-09-18T12:00:00.000Z') } },
    });
  });
});
