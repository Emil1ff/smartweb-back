import { randomUUID } from 'node:crypto';
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { OutboxEvent } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import { LiveGateway } from '@/modules/live/live.gateway';

@Injectable()
export class OutboxLivePublisherService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(OutboxLivePublisherService.name);
  private readonly instanceId = `${process.pid}:${randomUUID()}`;
  private readonly pollIntervalMs: number;
  private readonly lockTimeoutMs: number;
  private readonly maxAttempts: number;
  private timer?: NodeJS.Timeout;
  private polling = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: LiveGateway,
    config: ConfigService,
  ) {
    this.pollIntervalMs = Number(
      config.get<string>('OUTBOX_POLL_INTERVAL_MS', '600'),
    );
    this.lockTimeoutMs = Number(
      config.get<string>('OUTBOX_LOCK_TIMEOUT_MS', '30000'),
    );
    this.maxAttempts = Number(config.get<string>('OUTBOX_MAX_ATTEMPTS', '8'));
  }

  onModuleInit(): void {
    void this.drainOnce();
    this.timer = setInterval(() => void this.drainOnce(), this.pollIntervalMs);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async drainOnce(): Promise<number> {
    if (this.polling) return 0;
    this.polling = true;
    try {
      const events = await this.claimBatch();
      for (const event of events) await this.publish(event);
      return events.length;
    } catch (error) {
      this.logger.warn(`Live outbox poll failed: ${this.errorMessage(error)}`);
      return 0;
    } finally {
      this.polling = false;
    }
  }

  private async claimBatch(): Promise<OutboxEvent[]> {
    const staleBefore = new Date(Date.now() - this.lockTimeoutMs);
    const events = await this.prisma.$queryRaw<OutboxEvent[]>`
      UPDATE "OutboxEvent" AS event
      SET "lockedAt" = NOW(), "lockedBy" = ${this.instanceId}
      WHERE event.id IN (
        SELECT candidate.id
        FROM "OutboxEvent" AS candidate
        WHERE candidate."publishedAt" IS NULL
          AND candidate."deadLetteredAt" IS NULL
          AND candidate."availableAt" <= NOW()
          AND (candidate."lockedAt" IS NULL OR candidate."lockedAt" < ${staleBefore})
        ORDER BY candidate."occurredAt" ASC, candidate.id ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 100
      )
      RETURNING event.*
    `;
    return events.sort(
      (left, right) =>
        left.occurredAt.getTime() - right.occurredAt.getTime() ||
        left.id.localeCompare(right.id),
    );
  }

  private async publish(event: OutboxEvent): Promise<void> {
    try {
      if (!this.gateway.publish(event))
        throw new Error('Live gateway is not ready.');
      await this.prisma.outboxEvent.updateMany({
        where: {
          id: event.id,
          lockedBy: this.instanceId,
          publishedAt: null,
        },
        data: {
          publishedAt: new Date(),
          lockedAt: null,
          lockedBy: null,
          attempts: { increment: 1 },
          lastError: null,
        },
      });
      await this.markNotificationDelivered(event);
    } catch (error) {
      const attempts = event.attempts + 1;
      const deadLettered = attempts >= this.maxAttempts;
      const retryDelayMs = Math.min(60_000, 250 * 2 ** (attempts - 1));
      await this.prisma.outboxEvent.updateMany({
        where: { id: event.id, lockedBy: this.instanceId, publishedAt: null },
        data: {
          lockedAt: null,
          lockedBy: null,
          attempts,
          lastError: this.errorMessage(error).slice(0, 2_000),
          availableAt: new Date(Date.now() + retryDelayMs),
          deadLetteredAt: deadLettered ? new Date() : null,
        },
      });
      this.logger.warn(
        `Live event ${event.id} ${deadLettered ? 'dead-lettered' : 'scheduled for retry'} after attempt ${attempts}.`,
      );
    }
  }

  /** Sets UserNotification.deliveredAt once the live push succeeds. */
  private async markNotificationDelivered(event: OutboxEvent): Promise<void> {
    if (
      event.eventType !== 'platform.notification.created.v1' &&
      event.eventType !== 'application.notification.created.v1'
    ) {
      return;
    }
    const payload =
      event.payload &&
      typeof event.payload === 'object' &&
      !Array.isArray(event.payload)
        ? (event.payload as Record<string, unknown>)
        : {};
    const recipientId =
      typeof payload.recipientId === 'string' ? payload.recipientId : undefined;
    const userId =
      typeof payload.userId === 'string' ? payload.userId : undefined;
    const notificationId =
      typeof payload.notificationId === 'string'
        ? payload.notificationId
        : event.aggregateId;
    const where = recipientId
      ? { id: recipientId, deliveredAt: null }
      : userId
        ? { userId, notificationId, deliveredAt: null }
        : null;
    if (!where) return;
    try {
      await this.prisma.userNotification.updateMany({
        where,
        data: { deliveredAt: new Date() },
      });
    } catch (error) {
      this.logger.warn(
        `Failed to mark notification delivered: ${this.errorMessage(error)}`,
      );
    }
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : 'unknown error';
  }
}
