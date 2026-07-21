import {
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import * as QRCode from 'qrcode';
import { PrismaService } from '@/database/prisma.service';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import {
  buildLocalizedResponse,
  resolveLanguage,
  translateMessage,
  type LanguageCode,
} from '@/common/i18n/translations';
import { AuthService } from '@/modules/auth/services/auth.service';
import { CreateQrLoginDto } from '@/modules/auth/dto/qr-login/create-qr-login.dto';
import { ExchangeQrLoginDto } from '@/modules/auth/dto/qr-login/exchange-qr-login.dto';
import { AuthOutboxService } from '@/modules/auth/services/auth-outbox.service';
import { QrLoginStatus } from '@/modules/auth/enums/qr-login-status.enum';
import { hashAuthToken } from '@/modules/auth/utils/auth-hash.util';

type QrStatus = `${QrLoginStatus}`;
type QrState = {
  id: string;
  status: QrStatus;
  language: LanguageCode;
  browserSecretHash: string;
  challengeTokenHash: string;
  userId?: string;
  userDisplay?: string;
  device?: CreateQrLoginDto['device'];
  browserIp?: string | null;
  browserUserAgent?: string | null;
  createdAt: string;
  expiresAt: string;
  scannedAt?: string;
  approvedAt?: string;
};

@Injectable()
export class QrLoginService implements OnModuleDestroy {
  private readonly redis: Redis;
  private readonly ttlSeconds: number;
  private readonly recentAuthSeconds: number;

  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly requestContext: RequestContextService,
    private readonly authService: AuthService,
    private readonly outbox: AuthOutboxService,
  ) {
    this.redis = new Redis({
      host: config.get<string>('REDIS_HOST', '127.0.0.1'),
      port: Number(config.get<string>('REDIS_PORT', '6379')),
      maxRetriesPerRequest: 2,
    });
    this.ttlSeconds = Number(config.get<string>('AUTH_QR_TTL_SECONDS', '20'));
    this.recentAuthSeconds = Number(
      config.get<string>('TWO_FACTOR_RECENT_AUTH_SECONDS', '600'),
    );
  }

  async create(lang: string, dto: CreateQrLoginDto) {
    const language = resolveLanguage(lang);
    const id = randomUUID();
    const challengeToken = randomBytes(48).toString('base64url');
    const browserSecret = randomBytes(48).toString('base64url');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.ttlSeconds * 1000);
    const state: QrState = {
      id,
      status: 'CREATED',
      language,
      browserSecretHash: this.hash(browserSecret),
      challengeTokenHash: this.hash(challengeToken),
      device: dto.device,
      browserIp: this.requestContext.get()?.ip,
      browserUserAgent: this.requestContext.get()?.userAgent,
      createdAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
    };
    await this.redis
      .multi()
      .set(this.idKey(id), JSON.stringify(state), 'EX', this.ttlSeconds, 'NX')
      .set(
        this.tokenKey(state.challengeTokenHash),
        id,
        'EX',
        this.ttlSeconds,
        'NX',
      )
      .exec();
    await this.audit(null, 'AUTH_QR_LOGIN_CREATED', id);
    const qrPayload = `smartweb://qr-login?token=${encodeURIComponent(challengeToken)}`;
    return buildLocalizedResponse(language, {
      success: true,
      messageKey: 'auth.qr.created',
      data: {
        challengeId: id,
        browserSecret,
        qrPayload,
        qrCodeDataUrl: await QRCode.toDataURL(qrPayload, {
          width: 320,
          margin: 1,
          errorCorrectionLevel: 'M',
        }),
        expiresAt,
        pollAfterMs: 1500,
      },
    });
  }

  async status(lang: string, id: string, browserSecret?: string) {
    const language = resolveLanguage(lang);
    const state = await this.getById(id, language);
    this.assertBrowser(state, browserSecret, language);
    return buildLocalizedResponse(language, {
      success: true,
      messageKey: 'auth.qr.status',
      data: {
        challengeId: state.id,
        status: state.status,
        expiresAt: state.expiresAt,
        user:
          state.status === 'SCANNED' || state.status === 'APPROVED'
            ? { display: state.userDisplay }
            : undefined,
      },
    });
  }

  async scan(lang: string, token: string, actor: AuthenticatedUser) {
    const language = resolveLanguage(lang);
    const state = await this.getByToken(token, language);
    const userDisplay = actor.username;
    const result = await this.redis.eval(
      `local raw=redis.call('GET',KEYS[1]); if not raw then return 0 end
       local s=cjson.decode(raw)
       if s.status~='CREATED' then return -1 end
       s.status='SCANNED'; s.userId=ARGV[1]; s.userDisplay=ARGV[2]; s.scannedAt=ARGV[3]
       redis.call('SET',KEYS[1],cjson.encode(s),'KEEPTTL'); return 1`,
      1,
      this.idKey(state.id),
      actor.id,
      userDisplay,
      new Date().toISOString(),
    );
    if (Number(result) !== 1)
      throw new ConflictException({
        code: 'AUTH_QR_STATE_CONFLICT',
        message: translateMessage('auth.qr.state.conflict', language),
      });
    await this.audit(actor.id, 'AUTH_QR_LOGIN_SCANNED', state.id);
    return buildLocalizedResponse(language, {
      success: true,
      messageKey: 'auth.qr.scanned',
      data: {
        challengeId: state.id,
        browser: {
          ipAddress: state.browserIp,
          userAgent: state.browserUserAgent,
          device: state.device,
        },
        expiresAt: state.expiresAt,
      },
    });
  }

  async approve(lang: string, token: string, actor: AuthenticatedUser) {
    const language = resolveLanguage(lang);
    if (
      Date.now() - actor.authenticatedAt.getTime() >
      this.recentAuthSeconds * 1000
    )
      throw new UnauthorizedException({
        code: 'AUTH_RECENT_LOGIN_REQUIRED',
        message: translateMessage('auth.recent.required', language),
      });
    return this.mobileDecision(lang, token, actor, 'APPROVED');
  }

  async deny(lang: string, token: string, actor: AuthenticatedUser) {
    return this.mobileDecision(lang, token, actor, 'DENIED');
  }

  async exchange(lang: string, dto: ExchangeQrLoginDto) {
    const language = resolveLanguage(lang);
    const state = await this.getById(dto.challengeId, language);
    this.assertBrowser(state, dto.browserSecret, language);
    const raw = await this.redis.eval(
      `local value=redis.call('GET',KEYS[1]); if not value then return nil end
       local s=cjson.decode(value)
       if s.status~='APPROVED' or s.browserSecretHash~=ARGV[1] then return nil end
       s.status='CONSUMED'; redis.call('DEL',KEYS[1]); redis.call('DEL',KEYS[2])
       return cjson.encode(s)`,
      2,
      this.idKey(state.id),
      this.tokenKey(state.challengeTokenHash),
      this.hash(dto.browserSecret),
    );
    if (typeof raw !== 'string')
      throw new ConflictException({
        code: 'AUTH_QR_EXCHANGE_INVALID',
        message: translateMessage('auth.qr.exchange.invalid', language),
      });
    const consumed = JSON.parse(raw) as QrState;
    if (!consumed.userId)
      throw new ConflictException({
        code: 'AUTH_QR_EXCHANGE_INVALID',
        message: translateMessage('auth.qr.exchange.invalid', language),
      });
    await this.audit(consumed.userId, 'AUTH_QR_LOGIN_CONSUMED', consumed.id);
    return this.authService.completeQrLogin(
      consumed.language,
      consumed.userId,
      consumed.device,
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis.quit();
  }

  private async mobileDecision(
    lang: string,
    token: string,
    actor: AuthenticatedUser,
    decision: 'APPROVED' | 'DENIED',
  ) {
    const language = resolveLanguage(lang);
    const state = await this.getByToken(token, language);
    const result = await this.redis.eval(
      `local raw=redis.call('GET',KEYS[1]); if not raw then return 0 end
       local s=cjson.decode(raw)
       if s.status~='SCANNED' or s.userId~=ARGV[1] then return -1 end
       s.status=ARGV[2]; s.approvedAt=ARGV[3]
       redis.call('SET',KEYS[1],cjson.encode(s),'KEEPTTL'); return 1`,
      1,
      this.idKey(state.id),
      actor.id,
      decision,
      new Date().toISOString(),
    );
    if (Number(result) !== 1)
      throw new UnauthorizedException({
        code: 'AUTH_QR_OWNERSHIP_INVALID',
        message: translateMessage('auth.qr.ownership.invalid', language),
      });
    await this.audit(
      actor.id,
      decision === 'APPROVED'
        ? 'AUTH_QR_LOGIN_APPROVED'
        : 'AUTH_QR_LOGIN_DENIED',
      state.id,
    );
    return buildLocalizedResponse(language, {
      success: true,
      messageKey:
        decision === 'APPROVED' ? 'auth.qr.approved' : 'auth.qr.denied',
      data: { challengeId: state.id, status: decision },
    });
  }

  private async getByToken(
    token: string,
    language: LanguageCode,
  ): Promise<QrState> {
    const id = await this.redis.get(this.tokenKey(this.hash(token)));
    if (!id) throw this.notFound(language);
    return this.getById(id, language);
  }

  private async getById(id: string, language: LanguageCode): Promise<QrState> {
    const raw = await this.redis.get(this.idKey(id));
    if (!raw) throw this.notFound(language);
    return JSON.parse(raw) as QrState;
  }

  private assertBrowser(
    state: QrState,
    browserSecret: string | undefined,
    language: LanguageCode,
  ): void {
    const actual = Buffer.from(this.hash(browserSecret ?? ''), 'hex');
    const expected = Buffer.from(state.browserSecretHash, 'hex');
    if (!browserSecret || !timingSafeEqual(actual, expected))
      throw new UnauthorizedException({
        code: 'AUTH_QR_BROWSER_INVALID',
        message: translateMessage('auth.qr.browser.invalid', language),
      });
  }

  private notFound(language: LanguageCode) {
    return new NotFoundException({
      code: 'AUTH_QR_EXPIRED',
      message: translateMessage('auth.qr.expired', language),
    });
  }

  private audit(userId: string | null, action: string, resourceId: string) {
    const eventType = `iam.auth.qr_${action.replace('AUTH_QR_LOGIN_', '').toLowerCase()}.v1`;
    return this.prisma.$transaction(async (tx) => {
      await tx.auditLog.create({
        data: {
          userId,
          action,
          resource: 'QrLoginChallenge',
          resourceId,
          ipAddress: this.requestContext.get()?.ip,
          status: 'SUCCESS',
        },
      });
      await this.outbox.record(tx, {
        type: eventType,
        aggregateType: 'QrLoginChallenge',
        aggregateId: resourceId,
        userId,
      });
    });
  }

  private idKey(id: string): string {
    return `auth:qr:id:${id}`;
  }

  private tokenKey(hash: string): string {
    return `auth:qr:token:${hash}`;
  }

  private hash(value: string): string {
    return hashAuthToken(value);
  }
}
