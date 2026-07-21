import { Injectable, Logger, OnModuleDestroy, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

@Injectable()
export class AuthzCacheService implements OnModuleDestroy {
  private readonly logger = new Logger(AuthzCacheService.name);
  private readonly redis: Redis;
  private readonly ttlSeconds: number;
  private readonly prefix = 'iam:authz:user:';

  constructor(@Optional() config?: ConfigService) {
    this.ttlSeconds = Number(
      config?.get('AUTHZ_CACHE_TTL_SECONDS', '60') ?? '60',
    );
    this.redis = new Redis({
      host: config?.get<string>('REDIS_HOST', '127.0.0.1') ?? '127.0.0.1',
      port: Number(config?.get<string>('REDIS_PORT', '6379') ?? '6379'),
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    });
    this.redis.on('error', () => undefined);
  }

  onModuleDestroy(): void {
    if (this.redis.status !== 'end') this.redis.disconnect();
  }

  async get(userId: string): Promise<string[] | null> {
    try {
      await this.ensureConnected();
      const value = await this.redis.get(this.key(userId));
      if (!value) return null;
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed) &&
        parsed.every((item) => typeof item === 'string')
        ? parsed
        : null;
    } catch (error) {
      this.logFailure('read', error);
      return null;
    }
  }

  async set(userId: string, permissions: string[]): Promise<void> {
    try {
      await this.ensureConnected();
      await this.redis.set(
        this.key(userId),
        JSON.stringify([...new Set(permissions)]),
        'EX',
        this.ttlSeconds,
      );
    } catch (error) {
      this.logFailure('write', error);
    }
  }

  async invalidate(userId: string): Promise<void> {
    await this.invalidateMany([userId]);
  }

  async invalidateMany(userIds: string[]): Promise<void> {
    if (!userIds.length) return;
    try {
      await this.ensureConnected();
      await this.redis.del(
        ...new Set(userIds.map((userId) => this.key(userId))),
      );
    } catch (error) {
      this.logFailure('invalidate', error);
    }
  }

  private key(userId: string): string {
    return `${this.prefix}${userId}`;
  }

  private async ensureConnected(): Promise<void> {
    if (this.redis.status === 'wait') await this.redis.connect();
  }

  private logFailure(operation: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    this.logger.warn(
      `Authorization cache ${operation} failed; using database fallback: ${message}`,
    );
  }
}
