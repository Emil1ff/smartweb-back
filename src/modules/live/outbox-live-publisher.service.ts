import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '@/database/prisma.service';
import { LiveGateway } from '@/modules/live/live.gateway';

@Injectable()
export class OutboxLivePublisherService
  implements OnModuleInit, OnModuleDestroy
{
  private timer?: NodeJS.Timeout;
  private readonly logger = new Logger(OutboxLivePublisherService.name);
  private polling = false;
  private cursorOccurredAt = new Date();
  private cursorId = '';

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: LiveGateway,
  ) {}

  onModuleInit(): void {
    this.cursorOccurredAt = new Date(Date.now() - 250);
    this.timer = setInterval(() => void this.poll(), 600);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      const events = await this.prisma.outboxEvent.findMany({
        where: this.cursorId
          ? {
              OR: [
                { occurredAt: { gt: this.cursorOccurredAt } },
                {
                  occurredAt: this.cursorOccurredAt,
                  id: { gt: this.cursorId },
                },
              ],
            }
          : { occurredAt: { gt: this.cursorOccurredAt } },
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
        take: 100,
      });
      for (const event of events) {
        this.gateway.publish(event);
        this.cursorOccurredAt = event.occurredAt;
        this.cursorId = event.id;
      }
    } catch (error) {
      this.logger.warn(
        `Live outbox poll failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    } finally {
      this.polling = false;
    }
  }
}
