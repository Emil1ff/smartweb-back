import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailDeliveryProvider, EmailDeliveryStatus } from '@prisma/client';
import { Webhook } from 'standardwebhooks';
import { PrismaService } from '@/database/prisma.service';
import { EmailDeliveryLifecycleService } from '@/modules/integrations/services/email-delivery-lifecycle.service';
import { PlatformIntegrationsService } from '@/modules/integrations/services/platform-integrations.service';

const MAX_RAW_BODY_BYTES = 128 * 1024;
const MAX_SIGNATURE_LENGTH = 2_048;
const MAX_SECRET_LENGTH = 512;
const MAX_FUTURE_EVENT_SKEW_MS = 5 * 60 * 1_000;
const HASH_VERSION = 1;
const DEVELOPMENT_HASH_KEY =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

type HeaderValue = string | readonly string[] | undefined;

export interface ResendWebhookHeaders {
  svixId: HeaderValue;
  svixTimestamp: HeaderValue;
  svixSignature: HeaderValue;
}

export interface ResendWebhookIngestionResult {
  received: true;
  duplicate: boolean;
  applied: boolean;
}

interface VerifiedHeaders {
  eventId: string;
  timestamp: string;
  signature: string;
}

interface NormalizedEvent {
  eventType: string;
  status: EmailDeliveryStatus | null;
  providerMessageId: string | null;
  occurredAt: Date;
}

@Injectable()
export class ResendWebhookService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly integrations: PlatformIntegrationsService,
    private readonly lifecycle: EmailDeliveryLifecycleService,
    private readonly config: ConfigService,
  ) {}

  async ingest(
    rawBody: Buffer | undefined,
    headers: ResendWebhookHeaders,
  ): Promise<ResendWebhookIngestionResult> {
    const body = this.rawBody(rawBody);
    const verifiedHeaders = this.headers(headers);
    const secrets = await this.integrations.resendWebhookSecrets();
    this.verify(body, verifiedHeaders, secrets);

    // The signed bytes are deliberately parsed only after verification.
    const event = this.event(body);
    const hashVersion = this.currentHashVersion();
    const payloadHash = this.payloadHash(body, hashVersion);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const storedEvent = await tx.emailDeliveryEvent.create({
          data: {
            provider: EmailDeliveryProvider.RESEND,
            providerEventId: verifiedHeaders.eventId,
            providerMessageId: event.providerMessageId,
            eventType: event.eventType,
            status: event.status,
            payloadHash,
            occurredAt: event.occurredAt,
            metadata: {
              schemaVersion: 1,
              hashVersion,
              source: 'resend_webhook',
            },
          },
          select: { id: true },
        });

        if (event.status !== null && event.providerMessageId)
          await this.lifecycle.lockProviderMessage(
            tx,
            EmailDeliveryProvider.RESEND,
            event.providerMessageId,
          );

        const delivery =
          event.status !== null && event.providerMessageId
            ? await tx.emailDelivery.findUnique({
                where: {
                  provider_providerMessageId: {
                    provider: EmailDeliveryProvider.RESEND,
                    providerMessageId: event.providerMessageId,
                  },
                },
                select: { id: true },
              })
            : null;

        const applied = delivery
          ? await this.lifecycle.processStoredEvent(tx, {
              deliveryId: delivery.id,
              provider: EmailDeliveryProvider.RESEND,
              event: {
                id: storedEvent.id,
                eventType: event.eventType,
                status: event.status,
                occurredAt: event.occurredAt,
              },
            })
          : false;

        // Unknown event types have no lifecycle transition to reconcile. Known
        // events with a provider message id may have won the API response race,
        // so only those remain unresolved for markAccepted to reconcile.
        if (event.status === null)
          await tx.emailDeliveryEvent.update({
            where: { id: storedEvent.id },
            data: { processedAt: new Date() },
          });

        return {
          received: true,
          duplicate: false,
          applied,
        };
      });
    } catch (error) {
      if (this.isUniqueConflict(error)) {
        const duplicate = await this.prisma.emailDeliveryEvent.findUnique({
          where: {
            provider_providerEventId: {
              provider: EmailDeliveryProvider.RESEND,
              providerEventId: verifiedHeaders.eventId,
            },
          },
          select: { id: true, payloadHash: true, metadata: true },
        });
        if (duplicate) {
          const duplicatePayloadHash = this.payloadHash(
            body,
            this.storedHashVersion(duplicate.metadata),
          );
          if (this.safeHashEquals(duplicate.payloadHash, duplicatePayloadHash))
            return { received: true, duplicate: true, applied: false };
          throw new ConflictException({
            code: 'RESEND_WEBHOOK_EVENT_CONFLICT',
            message: 'The webhook event identifier was already used.',
          });
        }
      }
      throw error;
    }
  }

  private verify(
    rawBody: Buffer,
    headers: VerifiedHeaders,
    secrets: readonly string[] | undefined,
  ): void {
    const configuredSecrets = (secrets ?? [])
      .map((secret) => secret.trim())
      .filter(
        (secret) => secret.length > 0 && secret.length <= MAX_SECRET_LENGTH,
      );
    if (!configuredSecrets.length) {
      throw new ServiceUnavailableException({
        code: 'RESEND_WEBHOOK_NOT_CONFIGURED',
        message: 'Resend webhook verification is not configured.',
      });
    }

    const standardHeaders = {
      'webhook-id': headers.eventId,
      'webhook-timestamp': headers.timestamp,
      'webhook-signature': headers.signature,
    };
    for (const secret of configuredSecrets) {
      try {
        new Webhook(secret).verify(rawBody, standardHeaders, {
          jsonParse: false,
        });
        return;
      } catch {
        // Rotation may temporarily expose more than one valid signing secret.
      }
    }

    throw new UnauthorizedException({
      code: 'RESEND_WEBHOOK_SIGNATURE_INVALID',
      message: 'Resend webhook signature is invalid.',
    });
  }

  private rawBody(value: Buffer | undefined): Buffer {
    if (!Buffer.isBuffer(value) || value.length === 0) {
      throw new BadRequestException({
        code: 'RESEND_WEBHOOK_RAW_BODY_REQUIRED',
        message: 'The exact raw webhook body is required.',
      });
    }
    if (value.length > MAX_RAW_BODY_BYTES) {
      throw new BadRequestException({
        code: 'RESEND_WEBHOOK_BODY_TOO_LARGE',
        message: 'The webhook body exceeds the supported size.',
      });
    }
    return value;
  }

  private headers(headers: ResendWebhookHeaders): VerifiedHeaders {
    const eventId = this.header(
      headers.svixId,
      'svix-id',
      255,
      /^[A-Za-z0-9][A-Za-z0-9._:-]*$/,
    );
    const timestamp = this.header(
      headers.svixTimestamp,
      'svix-timestamp',
      32,
      /^\d+$/,
    );
    const signature = this.header(
      headers.svixSignature,
      'svix-signature',
      MAX_SIGNATURE_LENGTH,
      /^v\d+,[A-Za-z0-9+/=_-]+(?: v\d+,[A-Za-z0-9+/=_-]+)*$/,
    );
    return { eventId, timestamp, signature };
  }

  private header(
    value: HeaderValue,
    name: string,
    maxLength: number,
    format: RegExp,
  ): string {
    if (
      typeof value !== 'string' ||
      value.length === 0 ||
      value.length > maxLength ||
      !format.test(value)
    ) {
      throw new BadRequestException({
        code: 'RESEND_WEBHOOK_HEADERS_INVALID',
        message: `A valid ${name} header is required.`,
      });
    }
    return value;
  }

  private event(rawBody: Buffer): NormalizedEvent {
    let value: unknown;
    try {
      value = JSON.parse(rawBody.toString('utf8')) as unknown;
    } catch {
      throw new BadRequestException({
        code: 'RESEND_WEBHOOK_PAYLOAD_INVALID',
        message: 'The signed webhook payload is not valid JSON.',
      });
    }
    if (!this.isRecord(value)) this.invalidEvent();

    const eventType = value.type;
    if (
      typeof eventType !== 'string' ||
      !/^[a-z][a-z0-9._-]{0,99}$/.test(eventType)
    )
      this.invalidEvent();

    const createdAt = value.created_at;
    if (typeof createdAt !== 'string' || createdAt.length > 64)
      this.invalidEvent();
    const occurredAt = new Date(createdAt);
    if (Number.isNaN(occurredAt.getTime())) this.invalidEvent();
    if (occurredAt.getTime() > Date.now() + MAX_FUTURE_EVENT_SKEW_MS)
      this.invalidEvent();

    const data = value.data;
    if (data !== undefined && data !== null && !this.isRecord(data))
      this.invalidEvent();
    const emailId = this.isRecord(data) ? data.email_id : undefined;
    if (emailId !== undefined && emailId !== null) {
      if (
        typeof emailId !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,254}$/.test(emailId)
      )
        this.invalidEvent();
    }

    const status = this.status(eventType);
    if (status !== null && typeof emailId !== 'string') this.invalidEvent();

    return {
      eventType,
      status,
      providerMessageId: typeof emailId === 'string' ? emailId : null,
      occurredAt,
    };
  }

  private status(eventType: string): EmailDeliveryStatus | null {
    switch (eventType) {
      case 'email.sent':
        return EmailDeliveryStatus.SENT;
      case 'email.delivery_delayed':
        return EmailDeliveryStatus.DELAYED;
      case 'email.delivered':
        return EmailDeliveryStatus.DELIVERED;
      case 'email.bounced':
        return EmailDeliveryStatus.BOUNCED;
      case 'email.complained':
        return EmailDeliveryStatus.COMPLAINED;
      case 'email.suppressed':
        return EmailDeliveryStatus.SUPPRESSED;
      case 'email.failed':
        return EmailDeliveryStatus.FAILED;
      default:
        return null;
    }
  }

  private invalidEvent(): never {
    throw new BadRequestException({
      code: 'RESEND_WEBHOOK_EVENT_INVALID',
      message: 'The signed webhook event has invalid fields.',
    });
  }

  private isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  private payloadHash(rawBody: Buffer, hashVersion: number): string {
    return createHmac('sha256', this.hashKey(hashVersion))
      .update(`email-delivery:v${hashVersion}:resend-webhook-payload\0`, 'utf8')
      .update(rawBody)
      .digest('hex');
  }

  private hashKey(hashVersion: number): Buffer {
    const currentVersion = this.currentHashVersion();
    if (hashVersion === currentVersion) {
      const configured = this.config.get<string>('EMAIL_DELIVERY_HASH_KEY');
      if (configured && /^[a-f0-9]{64}$/i.test(configured))
        return Buffer.from(configured, 'hex');
      if (this.config.get<string>('NODE_ENV') !== 'production')
        return Buffer.from(DEVELOPMENT_HASH_KEY, 'hex');
      this.hashKeyUnavailable();
    }

    const previousKeys = this.previousHashKeys();
    const previous = previousKeys[String(hashVersion)];
    if (typeof previous === 'string' && /^[a-f0-9]{64}$/i.test(previous))
      return Buffer.from(previous, 'hex');
    this.hashKeyUnavailable();
  }

  private currentHashVersion(): number {
    const configured = this.config.get<string | number>(
      'EMAIL_DELIVERY_HASH_KEY_VERSION',
    );
    if (configured === undefined || configured === null || configured === '')
      return HASH_VERSION;
    const version =
      typeof configured === 'number' ? configured : Number(configured);
    if (
      Number.isSafeInteger(version) &&
      version > 0 &&
      version <= 2_147_483_647
    )
      return version;
    this.hashKeyUnavailable();
  }

  private previousHashKeys(): Record<string, string> {
    const configured = this.config.get<unknown>(
      'EMAIL_DELIVERY_HASH_PREVIOUS_KEYS',
    );
    if (configured === undefined || configured === null || configured === '')
      return {};
    let parsed: unknown = configured;
    if (typeof configured === 'string') {
      try {
        parsed = JSON.parse(configured) as unknown;
      } catch {
        // Environment validation normally rejects malformed key rings.
        this.hashKeyUnavailable();
      }
    }
    if (!this.isRecord(parsed)) this.hashKeyUnavailable();

    const currentVersion = this.currentHashVersion();
    const result: Record<string, string> = {};
    for (const [rawVersion, key] of Object.entries(parsed)) {
      const version = Number(rawVersion);
      if (
        !/^[1-9][0-9]*$/.test(rawVersion) ||
        !Number.isSafeInteger(version) ||
        version >= currentVersion ||
        version > 2_147_483_647 ||
        typeof key !== 'string' ||
        !/^[a-f0-9]{64}$/i.test(key)
      )
        this.hashKeyUnavailable();
      result[rawVersion] = key;
    }
    return result;
  }

  private storedHashVersion(metadata: unknown): number {
    if (this.isRecord(metadata)) {
      const version = metadata.hashVersion;
      if (
        typeof version === 'number' &&
        Number.isSafeInteger(version) &&
        version > 0 &&
        version <= 2_147_483_647
      )
        return version;
    }
    this.hashKeyUnavailable();
  }

  private hashKeyUnavailable(): never {
    throw new ServiceUnavailableException({
      code: 'EMAIL_DELIVERY_HASH_KEY_UNAVAILABLE',
      message: 'Email delivery hashing is not configured.',
    });
  }

  private safeHashEquals(left: string, right: string): boolean {
    if (!/^[a-f0-9]{64}$/i.test(left) || !/^[a-f0-9]{64}$/i.test(right))
      return false;
    return timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'));
  }

  private isUniqueConflict(error: unknown): boolean {
    return (
      !!error &&
      typeof error === 'object' &&
      (error as { code?: unknown }).code === 'P2002'
    );
  }
}
