import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { createHash, randomBytes } from 'crypto';
import type { LanguageCode } from '@/common/i18n/translations';
import type { DeviceInfoDto } from '@/modules/auth/dto/credentials/device-info.dto';

export type TwoFactorLoginChallenge = {
  userId: string;
  language: LanguageCode;
  device?: DeviceInfoDto;
  attempts: number;
  createdAt: string;
};

@Injectable()
export class TwoFactorChallengeService implements OnModuleDestroy {
  private readonly redis: Redis;

  constructor(private readonly config: ConfigService) {
    this.redis = new Redis({
      host: this.config.get<string>('REDIS_HOST', '127.0.0.1'),
      port: Number(this.config.get<string>('REDIS_PORT', '6379')),
      maxRetriesPerRequest: 2,
    });
  }

  async create(input: Omit<TwoFactorLoginChallenge, 'attempts' | 'createdAt'>) {
    const token = randomBytes(48).toString('base64url');
    const ttl = Number(
      this.config.get<string>('TWO_FACTOR_CHALLENGE_TTL_SECONDS', '300'),
    );
    await this.redis.set(
      this.key(token),
      JSON.stringify({
        ...input,
        attempts: 0,
        createdAt: new Date().toISOString(),
      }),
      'EX',
      ttl,
      'NX',
    );
    return { token, expiresIn: ttl };
  }

  async get(token: string): Promise<TwoFactorLoginChallenge | null> {
    const value = await this.redis.get(this.key(token));
    return value ? (JSON.parse(value) as TwoFactorLoginChallenge) : null;
  }

  async fail(token: string): Promise<number> {
    const maxAttempts = Number(
      this.config.get<string>('TWO_FACTOR_MAX_ATTEMPTS', '5'),
    );
    const result = await this.redis.eval(
      `local raw = redis.call('GET', KEYS[1])
       if not raw then return -1 end
       local value = cjson.decode(raw)
       value.attempts = value.attempts + 1
       if value.attempts >= tonumber(ARGV[1]) then
         redis.call('DEL', KEYS[1])
       else
         redis.call('SET', KEYS[1], cjson.encode(value), 'KEEPTTL')
       end
       return value.attempts`,
      1,
      this.key(token),
      maxAttempts,
    );
    return Number(result);
  }

  async consume(token: string): Promise<boolean> {
    return (await this.redis.del(this.key(token))) === 1;
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis.quit();
  }

  private key(token: string): string {
    return `auth:2fa:challenge:${createHash('sha256').update(token).digest('hex')}`;
  }
}
