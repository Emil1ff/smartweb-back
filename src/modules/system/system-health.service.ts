import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { PrismaService } from '@/database/prisma.service';

export interface DependencyHealth {
  status: 'up' | 'down';
  latencyMs: number;
}

@Injectable()
export class SystemHealthService {
  private readonly redisHost: string;
  private readonly redisPort: number;
  private readonly timeoutMs: number;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.redisHost = config.get<string>('REDIS_HOST', '127.0.0.1');
    this.redisPort = Number(config.get<string>('REDIS_PORT', '6379'));
    this.timeoutMs = Number(
      config.get<string>('HEALTH_CHECK_TIMEOUT_MS', '2000'),
    );
  }

  async readiness() {
    const [database, redis] = await Promise.all([
      this.check(() => this.prisma.$queryRaw`SELECT 1`),
      this.checkRedis(),
    ]);
    return {
      ready: database.status === 'up' && redis.status === 'up',
      checks: { database, redis },
    };
  }

  private async check(
    operation: () => Promise<unknown>,
  ): Promise<DependencyHealth> {
    const startedAt = Date.now();
    try {
      await this.withTimeout(operation());
      return { status: 'up', latencyMs: Date.now() - startedAt };
    } catch {
      return { status: 'down', latencyMs: Date.now() - startedAt };
    }
  }

  private checkRedis(): Promise<DependencyHealth> {
    return this.check(async () => {
      const client = new Redis({
        host: this.redisHost,
        port: this.redisPort,
        lazyConnect: true,
        connectTimeout: this.timeoutMs,
        maxRetriesPerRequest: 0,
        enableOfflineQueue: false,
        retryStrategy: () => null,
      });
      client.on('error', () => undefined);
      try {
        await client.connect();
        await client.ping();
      } finally {
        client.disconnect(false);
      }
    });
  }

  private async withTimeout<T>(operation: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        operation,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Dependency health check timed out.')),
            this.timeoutMs,
          );
          timer.unref();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
