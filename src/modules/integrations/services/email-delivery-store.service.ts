import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  EmailDeliveryProvider,
  EmailDeliveryStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import { EmailDeliveryLifecycleService } from '@/modules/integrations/services/email-delivery-lifecycle.service';

const DEFAULT_HASH_VERSION = 1;
const DEVELOPMENT_HASH_KEY =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

interface DeliveryRecord {
  id: string;
  provider: EmailDeliveryProvider;
  status: EmailDeliveryStatus;
  payloadHash: string;
  hashVersion: number;
  configurationVersion: number;
  providerMessageId: string | null;
  leaseToken: string | null;
  leaseExpiresAt: Date | null;
  dispatchStartedAt: Date | null;
  idempotencyExpiresAt: Date | null;
  uncertainAt: Date | null;
}

/** Fields that define the logical message independently of its provider. */
export interface EmailDeliverySemanticPayload {
  to: string;
  subject: string;
  text?: string;
  html?: string;
}

/** One transactional message. Bulk recipient lists need a separate ledger. */
export interface EmailDeliveryPayload extends EmailDeliverySemanticPayload {
  from: string;
  reply_to?: string;
}

export interface InspectEmailDeliveryInput {
  idempotencyKey: string;
  messageType: string;
  payload: EmailDeliverySemanticPayload;
}

export type InspectEmailDeliveryResult =
  | { found: false }
  | {
      found: true;
      deliveryId: string;
      provider: EmailDeliveryProvider;
      status: EmailDeliveryStatus;
      configurationVersion: number;
      providerMessageId?: string;
    };

export interface BeginEmailDeliveryAttemptInput {
  provider: EmailDeliveryProvider;
  configurationVersion: number;
  idempotencyKey: string;
  messageType: string;
  payload: EmailDeliveryPayload;
}

export interface BeginEmailDeliveryAttemptResult {
  deliveryId: string;
  provider: EmailDeliveryProvider;
  status: EmailDeliveryStatus;
  configurationVersion: number;
  shouldSend: boolean;
  leaseToken?: string;
  leaseExpiresAt?: Date;
  providerMessageId?: string;
}

export interface EmailDeliveryOutcomeResult {
  deliveryId: string;
  provider: EmailDeliveryProvider;
  status: EmailDeliveryStatus;
  configurationVersion: number;
  applied: boolean;
  providerMessageId?: string;
}

interface NormalizedSemanticMessage {
  messageType: string;
  recipient: string;
  subject: string;
  text: string | null;
  html: string | null;
}

export class EmailDeliveryStoreError extends Error {
  readonly code: string;
  readonly retryable: boolean;

  constructor(code: string, retryable = false) {
    super('Email delivery ledger operation failed.');
    this.name = 'EmailDeliveryStoreError';
    this.code = code;
    this.retryable = retryable;
  }
}

@Injectable()
export class EmailDeliveryStoreService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lifecycle: EmailDeliveryLifecycleService,
    private readonly config: ConfigService,
  ) {}

  /** Provider-independent lookup before current provider resolution. */
  async inspect(
    input: InspectEmailDeliveryInput,
  ): Promise<InspectEmailDeliveryResult> {
    this.assertIdempotencyKey(input.idempotencyKey);
    const semantic = this.normalizeSemantic(input.messageType, input.payload);
    const delivery = await this.find(input.idempotencyKey);
    if (!delivery) return { found: false };

    this.assertSameSemanticDelivery(delivery, semantic);
    return {
      found: true,
      deliveryId: delivery.id,
      provider: delivery.provider,
      status: delivery.status,
      configurationVersion: delivery.configurationVersion,
      ...(delivery.providerMessageId
        ? { providerMessageId: delivery.providerMessageId }
        : {}),
    };
  }

  /** Claims a safe pre-dispatch lease using the database clock. */
  async beginAttempt(
    input: BeginEmailDeliveryAttemptInput,
  ): Promise<BeginEmailDeliveryAttemptResult> {
    this.assertIdempotencyKey(input.idempotencyKey);
    this.assertConfigurationVersion(input.configurationVersion);
    this.singleAddress(input.payload.from, 'sender');
    if (input.payload.reply_to !== undefined)
      this.singleAddress(input.payload.reply_to, 'reply_to');
    const semantic = this.normalizeSemantic(input.messageType, input.payload);
    const leaseToken = randomUUID();
    let delivery = await this.find(input.idempotencyKey);

    if (!delivery) {
      const hashVersion = this.currentHashVersion();
      const inserted = await this.insertPending({
        id: randomUUID(),
        provider: input.provider,
        configurationVersion: input.configurationVersion,
        idempotencyKey: input.idempotencyKey,
        messageType: semantic.messageType,
        payloadHash: this.payloadHash(semantic, hashVersion),
        hashVersion,
        recipientHash: this.hmac('recipient', semantic.recipient, hashVersion),
        leaseToken,
      });
      if (inserted)
        return this.beginResult(
          inserted,
          true,
          leaseToken,
          inserted.leaseExpiresAt ?? undefined,
        );

      delivery = await this.find(input.idempotencyKey);
      if (!delivery)
        throw new EmailDeliveryStoreError(
          'email_delivery_ledger_conflict',
          true,
        );
    }

    this.assertSameSemanticDelivery(delivery, semantic);
    if (delivery.provider !== input.provider)
      throw new EmailDeliveryStoreError('email_delivery_provider_mismatch');

    switch (delivery.status) {
      case EmailDeliveryStatus.BLOCKED:
        if (input.configurationVersion <= delivery.configurationVersion)
          return this.beginResult(delivery, false);
        return this.claimBlocked(
          delivery,
          input.configurationVersion,
          leaseToken,
        );

      case EmailDeliveryStatus.PENDING:
        if (input.configurationVersion !== delivery.configurationVersion)
          throw new EmailDeliveryStoreError(
            'email_delivery_configuration_mismatch',
          );
        return this.claimPending(delivery, leaseToken);

      case EmailDeliveryStatus.DISPATCHING:
        if (input.configurationVersion !== delivery.configurationVersion)
          throw new EmailDeliveryStoreError(
            'email_delivery_configuration_mismatch',
          );
        return this.recoverDispatching(delivery, leaseToken);

      default:
        return this.beginResult(delivery, false);
    }
  }

  /** Records the no-return boundary immediately before provider I/O. */
  async markDispatchStarted(
    deliveryId: string,
    leaseToken: string,
  ): Promise<EmailDeliveryOutcomeResult> {
    this.assertLeaseToken(leaseToken);
    const rows = await this.prisma.$queryRaw<DeliveryRecord[]>(Prisma.sql`
      UPDATE "EmailDelivery"
      SET
        "status" = 'DISPATCHING'::"EmailDeliveryStatus",
        "dispatchStartedAt" = COALESCE("dispatchStartedAt", CURRENT_TIMESTAMP),
        "idempotencyExpiresAt" = CASE
          WHEN "provider" = 'RESEND'::"EmailDeliveryProvider"
            THEN COALESCE(
              "idempotencyExpiresAt",
              CURRENT_TIMESTAMP + INTERVAL '23 hours'
            )
          ELSE NULL
        END,
        "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = ${deliveryId}::uuid
        AND "leaseToken" = ${leaseToken}::uuid
        AND "leaseExpiresAt" > CURRENT_TIMESTAMP
        AND (
          "status" = 'PENDING'::"EmailDeliveryStatus"
          OR (
            "status" = 'DISPATCHING'::"EmailDeliveryStatus"
            AND "provider" = 'RESEND'::"EmailDeliveryProvider"
            AND "idempotencyExpiresAt" > CURRENT_TIMESTAMP
          )
        )
      RETURNING
        "id", "provider", "status", "payloadHash", "hashVersion",
        "configurationVersion", "providerMessageId", "leaseToken",
        "leaseExpiresAt", "dispatchStartedAt", "idempotencyExpiresAt",
        "uncertainAt"
    `);
    if (rows[0]) return this.outcome(rows[0], true);
    return this.outcome(await this.requireById(this.prisma, deliveryId), false);
  }

  async markAccepted(
    deliveryId: string,
    leaseToken: string,
    providerMessageId?: string,
  ): Promise<EmailDeliveryOutcomeResult> {
    this.assertLeaseToken(leaseToken);
    const normalizedProviderId =
      providerMessageId === undefined
        ? undefined
        : this.providerMessageId(providerMessageId);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const current = await this.findById(tx, deliveryId);
        if (!current)
          throw new EmailDeliveryStoreError('email_delivery_not_found');
        if (
          current.provider === EmailDeliveryProvider.RESEND &&
          !normalizedProviderId
        )
          throw new EmailDeliveryStoreError(
            'email_delivery_provider_id_required',
          );
        if (
          current.providerMessageId &&
          normalizedProviderId &&
          current.providerMessageId !== normalizedProviderId
        )
          throw new EmailDeliveryStoreError(
            'email_delivery_provider_message_mismatch',
          );

        if (normalizedProviderId)
          await this.lifecycle.lockProviderMessage(
            tx,
            current.provider,
            normalizedProviderId,
          );

        const updated = await tx.emailDelivery.updateMany({
          where: {
            id: deliveryId,
            status: EmailDeliveryStatus.DISPATCHING,
            leaseToken,
          },
          data: {
            status: EmailDeliveryStatus.ACCEPTED,
            ...(normalizedProviderId
              ? { providerMessageId: normalizedProviderId }
              : {}),
            acceptedAt: new Date(),
            blockedAt: null,
            failedAt: null,
            lastErrorCode: null,
            leaseToken: null,
            leaseExpiresAt: null,
          },
        });
        if (updated.count !== 1)
          return this.outcome(await this.requireById(tx, deliveryId), false);

        if (normalizedProviderId)
          await this.lifecycle.reconcileUnprocessedEvents(tx, {
            deliveryId,
            provider: current.provider,
            providerMessageId: normalizedProviderId,
          });

        return this.outcome(await this.requireById(tx, deliveryId), true);
      });
    } catch (error) {
      if (this.isUniqueConflict(error))
        throw new EmailDeliveryStoreError(
          'email_delivery_provider_message_conflict',
        );
      throw error;
    }
  }

  /** A definitive rejection means no provider-side message exists. */
  async markRetryableFailure(
    deliveryId: string,
    leaseToken: string,
    errorCode: string,
  ): Promise<EmailDeliveryOutcomeResult> {
    return this.markClaimOutcome(deliveryId, leaseToken, {
      status: EmailDeliveryStatus.PENDING,
      dispatchStartedAt: null,
      idempotencyExpiresAt: null,
      uncertainAt: null,
      blockedAt: null,
      failedAt: null,
      lastErrorCode: this.errorCode(errorCode),
    });
  }

  async markConfigurationFailure(
    deliveryId: string,
    leaseToken: string,
    errorCode: string,
  ): Promise<EmailDeliveryOutcomeResult> {
    return this.markClaimOutcome(deliveryId, leaseToken, {
      status: EmailDeliveryStatus.BLOCKED,
      dispatchStartedAt: null,
      idempotencyExpiresAt: null,
      uncertainAt: null,
      blockedAt: new Date(),
      failedAt: null,
      lastErrorCode: this.errorCode(errorCode),
    });
  }

  async markPermanentFailure(
    deliveryId: string,
    leaseToken: string,
    errorCode: string,
  ): Promise<EmailDeliveryOutcomeResult> {
    return this.markClaimOutcome(deliveryId, leaseToken, {
      status: EmailDeliveryStatus.FAILED,
      idempotencyExpiresAt: null,
      uncertainAt: null,
      blockedAt: null,
      failedAt: new Date(),
      lastErrorCode: this.errorCode(errorCode),
    });
  }

  /** SMTP becomes uncertain; Resend remains retryable only inside its window. */
  async markAmbiguousFailure(
    deliveryId: string,
    leaseToken: string,
    errorCode: string,
  ): Promise<EmailDeliveryOutcomeResult> {
    this.assertLeaseToken(leaseToken);
    const safeCode = this.errorCode(errorCode);
    const rows = await this.prisma.$queryRaw<DeliveryRecord[]>(Prisma.sql`
      UPDATE "EmailDelivery"
      SET
        "status" = CASE
          WHEN "provider" = 'SMTP'::"EmailDeliveryProvider"
            THEN 'UNCERTAIN'::"EmailDeliveryStatus"
          ELSE 'DISPATCHING'::"EmailDeliveryStatus"
        END,
        "uncertainAt" = CASE
          WHEN "provider" = 'SMTP'::"EmailDeliveryProvider"
            THEN CURRENT_TIMESTAMP
          ELSE "uncertainAt"
        END,
        "lastErrorCode" = ${safeCode},
        "leaseToken" = NULL,
        "leaseExpiresAt" = NULL,
        "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = ${deliveryId}::uuid
        AND "status" = 'DISPATCHING'::"EmailDeliveryStatus"
        AND "leaseToken" = ${leaseToken}::uuid
      RETURNING
        "id", "provider", "status", "payloadHash", "hashVersion",
        "configurationVersion", "providerMessageId", "leaseToken",
        "leaseExpiresAt", "dispatchStartedAt", "idempotencyExpiresAt",
        "uncertainAt"
    `);
    if (rows[0]) return this.outcome(rows[0], true);
    return this.outcome(await this.requireById(this.prisma, deliveryId), false);
  }

  async releaseBlocked(
    deliveryId: string,
    configurationVersion: number,
  ): Promise<EmailDeliveryOutcomeResult> {
    this.assertConfigurationVersion(configurationVersion);
    const updated = await this.prisma.emailDelivery.updateMany({
      where: {
        id: deliveryId,
        status: EmailDeliveryStatus.BLOCKED,
        configurationVersion: { lt: configurationVersion },
      },
      data: {
        status: EmailDeliveryStatus.PENDING,
        configurationVersion,
        dispatchStartedAt: null,
        idempotencyExpiresAt: null,
        uncertainAt: null,
        blockedAt: null,
        lastErrorCode: null,
      },
    });
    return this.outcome(
      await this.requireById(this.prisma, deliveryId),
      updated.count === 1,
    );
  }

  private async insertPending(input: {
    id: string;
    provider: EmailDeliveryProvider;
    configurationVersion: number;
    idempotencyKey: string;
    payloadHash: string;
    hashVersion: number;
    messageType: string;
    recipientHash: string;
    leaseToken: string;
  }): Promise<DeliveryRecord | null> {
    const rows = await this.prisma.$queryRaw<DeliveryRecord[]>(Prisma.sql`
      INSERT INTO "EmailDelivery" (
        "id", "provider", "status", "idempotencyKey", "payloadHash",
        "hashVersion", "configurationVersion", "messageType",
        "recipientHash", "attempts", "lastAttemptAt", "leaseToken",
        "leaseExpiresAt", "createdAt", "updatedAt"
      )
      VALUES (
        ${input.id}::uuid,
        CAST(${input.provider} AS "EmailDeliveryProvider"),
        'PENDING'::"EmailDeliveryStatus",
        ${input.idempotencyKey},
        ${input.payloadHash},
        ${input.hashVersion},
        ${input.configurationVersion},
        ${input.messageType},
        ${input.recipientHash},
        1,
        CURRENT_TIMESTAMP,
        ${input.leaseToken}::uuid,
        CURRENT_TIMESTAMP + INTERVAL '5 minutes',
        CURRENT_TIMESTAMP,
        CURRENT_TIMESTAMP
      )
      ON CONFLICT ("idempotencyKey") DO NOTHING
      RETURNING
        "id", "provider", "status", "payloadHash", "hashVersion",
        "configurationVersion", "providerMessageId", "leaseToken",
        "leaseExpiresAt", "dispatchStartedAt", "idempotencyExpiresAt",
        "uncertainAt"
    `);
    return rows[0] ?? null;
  }

  private async claimPending(
    delivery: DeliveryRecord,
    leaseToken: string,
  ): Promise<BeginEmailDeliveryAttemptResult> {
    const rows = await this.prisma.$queryRaw<DeliveryRecord[]>(Prisma.sql`
      UPDATE "EmailDelivery"
      SET
        "attempts" = "attempts" + 1,
        "lastAttemptAt" = CURRENT_TIMESTAMP,
        "lastErrorCode" = NULL,
        "leaseToken" = ${leaseToken}::uuid,
        "leaseExpiresAt" = CURRENT_TIMESTAMP + INTERVAL '5 minutes',
        "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = ${delivery.id}::uuid
        AND "status" = 'PENDING'::"EmailDeliveryStatus"
        AND "configurationVersion" = ${delivery.configurationVersion}
        AND (
          "leaseToken" IS NULL
          OR "leaseExpiresAt" IS NULL
          OR "leaseExpiresAt" <= CURRENT_TIMESTAMP
        )
      RETURNING
        "id", "provider", "status", "payloadHash", "hashVersion",
        "configurationVersion", "providerMessageId", "leaseToken",
        "leaseExpiresAt", "dispatchStartedAt", "idempotencyExpiresAt",
        "uncertainAt"
    `);
    if (rows[0])
      return this.beginResult(
        rows[0],
        true,
        leaseToken,
        rows[0].leaseExpiresAt ?? undefined,
      );
    return this.beginResult(
      await this.requireById(this.prisma, delivery.id),
      false,
    );
  }

  private async claimBlocked(
    delivery: DeliveryRecord,
    configurationVersion: number,
    leaseToken: string,
  ): Promise<BeginEmailDeliveryAttemptResult> {
    const rows = await this.prisma.$queryRaw<DeliveryRecord[]>(Prisma.sql`
      UPDATE "EmailDelivery"
      SET
        "status" = 'PENDING'::"EmailDeliveryStatus",
        "configurationVersion" = ${configurationVersion},
        "attempts" = "attempts" + 1,
        "lastAttemptAt" = CURRENT_TIMESTAMP,
        "lastErrorCode" = NULL,
        "dispatchStartedAt" = NULL,
        "idempotencyExpiresAt" = NULL,
        "uncertainAt" = NULL,
        "blockedAt" = NULL,
        "failedAt" = NULL,
        "leaseToken" = ${leaseToken}::uuid,
        "leaseExpiresAt" = CURRENT_TIMESTAMP + INTERVAL '5 minutes',
        "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = ${delivery.id}::uuid
        AND "status" = 'BLOCKED'::"EmailDeliveryStatus"
        AND "configurationVersion" = ${delivery.configurationVersion}
        AND "configurationVersion" < ${configurationVersion}
      RETURNING
        "id", "provider", "status", "payloadHash", "hashVersion",
        "configurationVersion", "providerMessageId", "leaseToken",
        "leaseExpiresAt", "dispatchStartedAt", "idempotencyExpiresAt",
        "uncertainAt"
    `);
    if (rows[0])
      return this.beginResult(
        rows[0],
        true,
        leaseToken,
        rows[0].leaseExpiresAt ?? undefined,
      );
    return this.beginResult(
      await this.requireById(this.prisma, delivery.id),
      false,
    );
  }

  private async recoverDispatching(
    delivery: DeliveryRecord,
    leaseToken: string,
  ): Promise<BeginEmailDeliveryAttemptResult> {
    if (delivery.provider === EmailDeliveryProvider.RESEND) {
      const claimed = await this.prisma.$queryRaw<DeliveryRecord[]>(Prisma.sql`
        UPDATE "EmailDelivery"
        SET
          "attempts" = "attempts" + 1,
          "lastAttemptAt" = CURRENT_TIMESTAMP,
          "leaseToken" = ${leaseToken}::uuid,
          "leaseExpiresAt" = CURRENT_TIMESTAMP + INTERVAL '5 minutes',
          "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = ${delivery.id}::uuid
          AND "provider" = 'RESEND'::"EmailDeliveryProvider"
          AND "status" = 'DISPATCHING'::"EmailDeliveryStatus"
          AND "configurationVersion" = ${delivery.configurationVersion}
          AND "idempotencyExpiresAt" > CURRENT_TIMESTAMP
          AND (
            "leaseToken" IS NULL
            OR "leaseExpiresAt" IS NULL
            OR "leaseExpiresAt" <= CURRENT_TIMESTAMP
          )
        RETURNING
          "id", "provider", "status", "payloadHash", "hashVersion",
          "configurationVersion", "providerMessageId", "leaseToken",
          "leaseExpiresAt", "dispatchStartedAt", "idempotencyExpiresAt",
          "uncertainAt"
      `);
      if (claimed[0])
        return this.beginResult(
          claimed[0],
          true,
          leaseToken,
          claimed[0].leaseExpiresAt ?? undefined,
        );
    }

    const uncertain = await this.prisma.$queryRaw<DeliveryRecord[]>(Prisma.sql`
      UPDATE "EmailDelivery"
      SET
        "status" = 'UNCERTAIN'::"EmailDeliveryStatus",
        "uncertainAt" = CURRENT_TIMESTAMP,
        "lastErrorCode" = 'email_delivery_dispatch_uncertain',
        "leaseToken" = NULL,
        "leaseExpiresAt" = NULL,
        "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = ${delivery.id}::uuid
        AND "status" = 'DISPATCHING'::"EmailDeliveryStatus"
        AND (
          "leaseToken" IS NULL
          OR "leaseExpiresAt" IS NULL
          OR "leaseExpiresAt" <= CURRENT_TIMESTAMP
        )
        AND (
          "provider" = 'SMTP'::"EmailDeliveryProvider"
          OR "idempotencyExpiresAt" IS NULL
          OR "idempotencyExpiresAt" <= CURRENT_TIMESTAMP
        )
      RETURNING
        "id", "provider", "status", "payloadHash", "hashVersion",
        "configurationVersion", "providerMessageId", "leaseToken",
        "leaseExpiresAt", "dispatchStartedAt", "idempotencyExpiresAt",
        "uncertainAt"
    `);
    if (uncertain[0]) return this.beginResult(uncertain[0], false);

    return this.beginResult(
      await this.requireById(this.prisma, delivery.id),
      false,
    );
  }

  private async markClaimOutcome(
    deliveryId: string,
    leaseToken: string,
    data: Prisma.EmailDeliveryUpdateManyMutationInput,
  ): Promise<EmailDeliveryOutcomeResult> {
    this.assertLeaseToken(leaseToken);
    const updated = await this.prisma.emailDelivery.updateMany({
      where: {
        id: deliveryId,
        status: {
          in: [EmailDeliveryStatus.PENDING, EmailDeliveryStatus.DISPATCHING],
        },
        leaseToken,
      },
      data: {
        ...data,
        leaseToken: null,
        leaseExpiresAt: null,
      },
    });
    return this.outcome(
      await this.requireById(this.prisma, deliveryId),
      updated.count === 1,
    );
  }

  private async find(idempotencyKey: string): Promise<DeliveryRecord | null> {
    return this.prisma.emailDelivery.findUnique({
      where: { idempotencyKey },
      select: this.selection(),
    });
  }

  private async findById(
    client: Pick<PrismaService, 'emailDelivery'> | Prisma.TransactionClient,
    id: string,
  ): Promise<DeliveryRecord | null> {
    return client.emailDelivery.findUnique({
      where: { id },
      select: this.selection(),
    });
  }

  private async requireById(
    client: Pick<PrismaService, 'emailDelivery'> | Prisma.TransactionClient,
    id: string,
  ): Promise<DeliveryRecord> {
    const delivery = await this.findById(client, id);
    if (!delivery)
      throw new EmailDeliveryStoreError('email_delivery_not_found');
    return delivery;
  }

  private selection() {
    return {
      id: true,
      provider: true,
      status: true,
      payloadHash: true,
      hashVersion: true,
      configurationVersion: true,
      providerMessageId: true,
      leaseToken: true,
      leaseExpiresAt: true,
      dispatchStartedAt: true,
      idempotencyExpiresAt: true,
      uncertainAt: true,
    } as const;
  }

  private assertSameSemanticDelivery(
    delivery: DeliveryRecord,
    semantic: NormalizedSemanticMessage,
  ): void {
    const expected = this.payloadHash(semantic, delivery.hashVersion);
    if (!this.safeHashEquals(delivery.payloadHash, expected))
      throw new EmailDeliveryStoreError('email_delivery_payload_mismatch');
  }

  private normalizeSemantic(
    messageType: string,
    payload: EmailDeliverySemanticPayload,
  ): NormalizedSemanticMessage {
    return {
      messageType: this.messageType(messageType),
      recipient: this.singleAddress(payload.to, 'recipient'),
      subject: this.messageSubject(payload.subject),
      text: this.optionalBody(payload.text, 'text'),
      html: this.optionalBody(payload.html, 'html'),
    };
  }

  private payloadHash(
    semantic: NormalizedSemanticMessage,
    version: number,
  ): string {
    return this.hmac(
      'payload',
      JSON.stringify({
        messageType: semantic.messageType,
        to: semantic.recipient,
        subject: semantic.subject,
        text: semantic.text,
        html: semantic.html,
      }),
      version,
    );
  }

  private hmac(
    purpose: 'payload' | 'recipient',
    value: string,
    version: number,
  ): string {
    return createHmac('sha256', this.hashKeyForVersion(version))
      .update(`email-delivery:v${version}:${purpose}\0`, 'utf8')
      .update(value, 'utf8')
      .digest('hex');
  }

  private currentHashVersion(): number {
    const raw = this.config.get<string | number>(
      'EMAIL_DELIVERY_HASH_KEY_VERSION',
    );
    const version = raw === undefined ? DEFAULT_HASH_VERSION : Number(raw);
    if (
      !Number.isSafeInteger(version) ||
      version <= 0 ||
      version > 2_147_483_647
    )
      throw new EmailDeliveryStoreError('email_delivery_hash_version_invalid');
    return version;
  }

  private hashKeyForVersion(version: number): Buffer {
    if (
      !Number.isSafeInteger(version) ||
      version <= 0 ||
      version > 2_147_483_647
    )
      throw new EmailDeliveryStoreError(
        'email_delivery_hash_version_unavailable',
      );

    const currentVersion = this.currentHashVersion();
    if (version === currentVersion) {
      const configured = this.config.get<string>('EMAIL_DELIVERY_HASH_KEY');
      if (configured && /^[a-f0-9]{64}$/i.test(configured))
        return Buffer.from(configured, 'hex');
      if (this.config.get<string>('NODE_ENV') === 'production')
        throw new EmailDeliveryStoreError(
          'email_delivery_hash_key_unavailable',
        );
      return Buffer.from(DEVELOPMENT_HASH_KEY, 'hex');
    }

    const key = this.previousHashKeys().get(version);
    if (!key)
      throw new EmailDeliveryStoreError(
        'email_delivery_hash_version_unavailable',
      );
    return Buffer.from(key, 'hex');
  }

  private previousHashKeys(): Map<number, string> {
    const raw = this.config.get<string>('EMAIL_DELIVERY_HASH_PREVIOUS_KEYS');
    if (!raw?.trim()) return new Map();

    try {
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error('invalid keyring');
      const result = new Map<number, string>();
      for (const [rawVersion, key] of Object.entries(value)) {
        const version = Number(rawVersion);
        if (
          !/^[1-9][0-9]*$/.test(rawVersion) ||
          !Number.isSafeInteger(version) ||
          version > 2_147_483_647 ||
          typeof key !== 'string' ||
          !/^[a-f0-9]{64}$/i.test(key)
        )
          throw new Error('invalid keyring entry');
        result.set(version, key);
      }
      const currentVersion = this.currentHashVersion();
      if ([...result.keys()].some((version) => version >= currentVersion))
        throw new Error('non-historical key version');
      return result;
    } catch {
      throw new EmailDeliveryStoreError('email_delivery_hash_keyring_invalid');
    }
  }

  private safeHashEquals(left: string, right: string): boolean {
    if (!/^[a-f0-9]{64}$/i.test(left) || !/^[a-f0-9]{64}$/i.test(right))
      return false;
    return timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'));
  }

  private singleAddress(value: unknown, field: string): string {
    if (typeof value !== 'string')
      throw new EmailDeliveryStoreError(
        `email_delivery_${field}_must_be_single`,
      );
    const raw = value.trim();
    if (!raw || raw.length > 500 || /[\r\n]/.test(raw) || /[,;]/.test(raw))
      throw new EmailDeliveryStoreError(
        `email_delivery_${field}_must_be_single`,
      );

    const bracketed = raw.match(/^[^<>]*<\s*([^<>]+)\s*>$/);
    if ((raw.includes('<') || raw.includes('>')) && !bracketed)
      throw new EmailDeliveryStoreError(`email_delivery_${field}_invalid`);
    const normalized = (bracketed?.[1] ?? raw).trim().toLowerCase();
    if (
      normalized.length > 320 ||
      !/^[^@\s<>(),;:]+@[^@\s<>(),;:]+$/.test(normalized)
    )
      throw new EmailDeliveryStoreError(`email_delivery_${field}_invalid`);
    return normalized;
  }

  private messageSubject(value: unknown): string {
    if (
      typeof value !== 'string' ||
      !value.trim() ||
      value.length > 998 ||
      /[\r\n]/.test(value)
    )
      throw new EmailDeliveryStoreError('email_delivery_subject_invalid');
    return value;
  }

  private optionalBody(value: unknown, field: 'text' | 'html'): string | null {
    if (value === undefined) return null;
    if (typeof value !== 'string')
      throw new EmailDeliveryStoreError(`email_delivery_${field}_invalid`);
    return value;
  }

  private providerMessageId(value: string): string {
    const normalized = value.trim();
    if (!normalized || normalized.length > 255 || /[\r\n]/.test(normalized))
      throw new EmailDeliveryStoreError('email_delivery_provider_id_invalid');
    return normalized;
  }

  private beginResult(
    delivery: DeliveryRecord,
    shouldSend: boolean,
    leaseToken?: string,
    leaseExpiresAt?: Date,
  ): BeginEmailDeliveryAttemptResult {
    return {
      deliveryId: delivery.id,
      provider: delivery.provider,
      status: delivery.status,
      configurationVersion: delivery.configurationVersion,
      shouldSend,
      ...(leaseToken ? { leaseToken } : {}),
      ...(leaseExpiresAt ? { leaseExpiresAt } : {}),
      ...(delivery.providerMessageId
        ? { providerMessageId: delivery.providerMessageId }
        : {}),
    };
  }

  private outcome(
    delivery: DeliveryRecord,
    applied: boolean,
  ): EmailDeliveryOutcomeResult {
    return {
      deliveryId: delivery.id,
      provider: delivery.provider,
      status: delivery.status,
      configurationVersion: delivery.configurationVersion,
      applied,
      ...(delivery.providerMessageId
        ? { providerMessageId: delivery.providerMessageId }
        : {}),
    };
  }

  private messageType(value: string): string {
    const normalized = value.trim();
    if (!/^[A-Za-z][A-Za-z0-9_.:-]{0,99}$/.test(normalized))
      throw new EmailDeliveryStoreError('email_delivery_message_type_invalid');
    return normalized;
  }

  private errorCode(value: string): string {
    const normalized = value.trim().toLowerCase();
    if (/^[a-z][a-z0-9_]{0,99}$/.test(normalized)) return normalized;
    return 'email_delivery_error';
  }

  private assertConfigurationVersion(value: number): void {
    if (!Number.isSafeInteger(value) || value < 0)
      throw new EmailDeliveryStoreError(
        'email_delivery_configuration_version_invalid',
      );
  }

  private assertLeaseToken(value: string): void {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        value,
      )
    )
      throw new EmailDeliveryStoreError('email_delivery_lease_token_invalid');
  }

  private assertIdempotencyKey(value: string): void {
    if (!value || value.length > 256 || /[\r\n]/.test(value))
      throw new EmailDeliveryStoreError('invalid_idempotency_key');
  }

  private isUniqueConflict(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false;
    const code = (error as { code?: unknown }).code;
    return code === 'P2002' || code === '23505';
  }
}
