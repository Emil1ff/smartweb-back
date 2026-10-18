/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access */
import { createHash, createHmac } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import { EmailDeliveryProvider, EmailDeliveryStatus } from '@prisma/client';
import { Webhook } from 'standardwebhooks';
import { EmailDeliveryLifecycleService } from '@/modules/integrations/services/email-delivery-lifecycle.service';
import { ResendWebhookService } from '@/modules/integrations/services/resend-webhook.service';

const SECRET = `whsec_${Buffer.from('smartweb-resend-webhook-secret').toString(
  'base64',
)}`;
const HASH_KEY = 'fedcba9876543210'.repeat(4);
const ROTATED_HASH_KEY = '0123fedcba987654'.repeat(4);

describe('ResendWebhookService', () => {
  let transactionClient: ReturnType<typeof createTransactionClient>;
  let prisma: {
    $transaction: jest.Mock;
    emailDeliveryEvent: {
      findUnique: jest.Mock;
    };
  };
  let integrations: {
    resendWebhookSecrets: jest.Mock;
  };
  let config: {
    get: jest.Mock;
  };
  let service: ResendWebhookService;

  beforeEach(() => {
    transactionClient = createTransactionClient();
    prisma = {
      $transaction: jest.fn(
        async (operation: (tx: typeof transactionClient) => Promise<unknown>) =>
          operation(transactionClient),
      ),
      emailDeliveryEvent: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
    };
    integrations = {
      resendWebhookSecrets: jest.fn().mockResolvedValue([SECRET]),
    };
    config = {
      get: jest.fn((name: string) => {
        if (name === 'EMAIL_DELIVERY_HASH_KEY') return HASH_KEY;
        if (name === 'EMAIL_DELIVERY_HASH_KEY_VERSION') return '1';
        if (name === 'NODE_ENV') return 'test';
        return undefined;
      }),
    };
    service = new ResendWebhookService(
      prisma as never,
      integrations as never,
      new EmailDeliveryLifecycleService(),
      config as never,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('verifies, stores and applies a valid delivery event atomically', async () => {
    const occurredAt = '2026-10-18T10:15:30.000Z';
    const signed = signedEvent('msg_event_delivered', {
      type: 'email.delivered',
      created_at: occurredAt,
      data: {
        email_id: 'email_123',
        from: 'SmartCare <noreply@smartcare.example>',
        to: ['patient@example.com'],
        subject: 'Private appointment details',
      },
    });
    transactionClient.emailDelivery.findUnique.mockResolvedValue({
      id: 'delivery-1',
    });
    transactionClient.emailDelivery.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      service.ingest(signed.rawBody, signed.headers),
    ).resolves.toEqual({ received: true, duplicate: false, applied: true });

    expect(integrations.resendWebhookSecrets).toHaveBeenCalledTimes(1);
    expect(transactionClient.emailDeliveryEvent.create).toHaveBeenCalledWith({
      data: {
        provider: EmailDeliveryProvider.RESEND,
        providerEventId: 'msg_event_delivered',
        providerMessageId: 'email_123',
        eventType: 'email.delivered',
        status: EmailDeliveryStatus.DELIVERED,
        payloadHash: expect.stringMatching(/^[a-f0-9]{64}$/),
        occurredAt: new Date(occurredAt),
        metadata: {
          schemaVersion: 1,
          hashVersion: 1,
          source: 'resend_webhook',
        },
      },
      select: { id: true },
    });
    expect(
      transactionClient.emailDeliveryEvent.create.mock.invocationCallOrder[0],
    ).toBeLessThan(
      transactionClient.emailDelivery.findUnique.mock.invocationCallOrder[0],
    );
    expect(transactionClient.emailDelivery.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'delivery-1',
        provider: EmailDeliveryProvider.RESEND,
        status: {
          in: [
            EmailDeliveryStatus.PENDING,
            EmailDeliveryStatus.DISPATCHING,
            EmailDeliveryStatus.UNCERTAIN,
            EmailDeliveryStatus.ACCEPTED,
            EmailDeliveryStatus.SENT,
            EmailDeliveryStatus.DELAYED,
          ],
        },
        OR: [
          { lifecycleOccurredAt: null },
          { lifecycleOccurredAt: { lte: new Date(occurredAt) } },
        ],
      },
      data: {
        status: EmailDeliveryStatus.DELIVERED,
        lifecycleOccurredAt: new Date(occurredAt),
        leaseToken: null,
        leaseExpiresAt: null,
        deliveredAt: new Date(occurredAt),
      },
    });
    expect(
      transactionClient.emailDeliveryEvent.updateMany,
    ).toHaveBeenCalledWith({
      where: { id: 'stored-event-1', processedAt: null },
      data: {
        deliveryId: 'delivery-1',
        processedAt: expect.any(Date),
      },
    });
    expect(transactionClient.outboxEvent.create).toHaveBeenCalledWith({
      data: {
        eventType: 'email.delivery.updated.v1',
        aggregateType: 'EmailDelivery',
        aggregateId: 'delivery-1',
        payload: {
          deliveryId: 'delivery-1',
          provider: EmailDeliveryProvider.RESEND,
          status: EmailDeliveryStatus.DELIVERED,
          sourceEventType: 'email.delivered',
          occurredAt,
        },
      },
    });

    const persistedArguments = JSON.stringify({
      event: transactionClient.emailDeliveryEvent.create.mock.calls[0],
      delivery: transactionClient.emailDelivery.updateMany.mock.calls[0],
      outbox: transactionClient.outboxEvent.create.mock.calls[0],
    });
    expect(persistedArguments).not.toContain('patient@example.com');
    expect(persistedArguments).not.toContain('Private appointment details');
    expect(persistedArguments).not.toContain('svix-signature');
    expect(persistedArguments).not.toContain(signed.headers.svixSignature);
  });

  it('stores a domain-separated HMAC instead of a plain payload SHA-256', async () => {
    const signed = signedEvent('msg_hmac_hash', validPayload());
    transactionClient.emailDelivery.findUnique.mockResolvedValue(null);

    await service.ingest(signed.rawBody, signed.headers);

    const storedHash =
      transactionClient.emailDeliveryEvent.create.mock.calls[0][0].data
        .payloadHash;
    const expected = webhookPayloadHash(signed.rawBody, 1, HASH_KEY);
    const plainSha = createHash('sha256').update(signed.rawBody).digest('hex');
    expect(storedHash).toBe(expected);
    expect(storedHash).not.toBe(plainSha);
  });

  it('rejects an invalid signature before parsing or persistence', async () => {
    const signed = signedEvent('msg_invalid_signature', validPayload());
    const otherPayload = Buffer.from(
      JSON.stringify({ ...validPayload(), type: 'email.bounced' }),
    );
    const forgedSignature = new Webhook(SECRET).sign(
      'msg_invalid_signature',
      signed.timestamp,
      otherPayload,
    );

    await expect(
      service.ingest(signed.rawBody, {
        ...signed.headers,
        svixSignature: forgedSignature,
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('returns success for a duplicate P2002 without reapplying it', async () => {
    const signed = signedEvent('msg_duplicate', validPayload());
    transactionClient.emailDeliveryEvent.create.mockRejectedValue(
      Object.assign(new Error('duplicate'), { code: 'P2002' }),
    );
    prisma.emailDeliveryEvent.findUnique.mockResolvedValue({
      id: 'existing-event',
      payloadHash: webhookPayloadHash(signed.rawBody, 1, HASH_KEY),
      metadata: { schemaVersion: 1, hashVersion: 1, source: 'resend_webhook' },
    });

    await expect(
      service.ingest(signed.rawBody, signed.headers),
    ).resolves.toEqual({ received: true, duplicate: true, applied: false });
    expect(prisma.emailDeliveryEvent.findUnique).toHaveBeenCalledWith({
      where: {
        provider_providerEventId: {
          provider: EmailDeliveryProvider.RESEND,
          providerEventId: 'msg_duplicate',
        },
      },
      select: { id: true, payloadHash: true, metadata: true },
    });
    expect(transactionClient.emailDelivery.findUnique).not.toHaveBeenCalled();
    expect(transactionClient.emailDelivery.updateMany).not.toHaveBeenCalled();
    expect(transactionClient.outboxEvent.create).not.toHaveBeenCalled();
  });

  it('rejects a reused event id when its signed payload differs', async () => {
    const signed = signedEvent('msg_payload_conflict', validPayload());
    transactionClient.emailDeliveryEvent.create.mockRejectedValue(
      Object.assign(new Error('duplicate'), { code: 'P2002' }),
    );
    prisma.emailDeliveryEvent.findUnique.mockResolvedValue({
      id: 'existing-event',
      payloadHash: '0'.repeat(64),
      metadata: { schemaVersion: 1, hashVersion: 1, source: 'resend_webhook' },
    });

    await expect(
      service.ingest(signed.rawBody, signed.headers),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(transactionClient.emailDelivery.updateMany).not.toHaveBeenCalled();
    expect(transactionClient.outboxEvent.create).not.toHaveBeenCalled();
  });

  it('matches an exact duplicate with its stored hash version after key rotation', async () => {
    const signed = signedEvent('msg_rotated_duplicate', validPayload());
    config.get.mockImplementation((name: string) => {
      if (name === 'EMAIL_DELIVERY_HASH_KEY') return ROTATED_HASH_KEY;
      if (name === 'EMAIL_DELIVERY_HASH_KEY_VERSION') return '2';
      if (name === 'EMAIL_DELIVERY_HASH_PREVIOUS_KEYS')
        return JSON.stringify({ 1: HASH_KEY });
      if (name === 'NODE_ENV') return 'production';
      return undefined;
    });
    transactionClient.emailDeliveryEvent.create.mockRejectedValue(
      Object.assign(new Error('duplicate'), { code: 'P2002' }),
    );
    prisma.emailDeliveryEvent.findUnique.mockResolvedValue({
      id: 'existing-event',
      payloadHash: webhookPayloadHash(signed.rawBody, 1, HASH_KEY),
      metadata: { schemaVersion: 1, hashVersion: 1, source: 'resend_webhook' },
    });

    await expect(
      service.ingest(signed.rawBody, signed.headers),
    ).resolves.toEqual({ received: true, duplicate: true, applied: false });
  });

  it('fails closed when an exact duplicate references an unavailable old key', async () => {
    const signed = signedEvent('msg_missing_old_key', validPayload());
    config.get.mockImplementation((name: string) => {
      if (name === 'EMAIL_DELIVERY_HASH_KEY') return ROTATED_HASH_KEY;
      if (name === 'EMAIL_DELIVERY_HASH_KEY_VERSION') return '2';
      if (name === 'NODE_ENV') return 'production';
      return undefined;
    });
    transactionClient.emailDeliveryEvent.create.mockRejectedValue(
      Object.assign(new Error('duplicate'), { code: 'P2002' }),
    );
    prisma.emailDeliveryEvent.findUnique.mockResolvedValue({
      id: 'existing-event',
      payloadHash: webhookPayloadHash(signed.rawBody, 1, HASH_KEY),
      metadata: { schemaVersion: 1, hashVersion: 1, source: 'resend_webhook' },
    });

    await expect(
      service.ingest(signed.rawBody, signed.headers),
    ).rejects.toMatchObject({
      response: { code: 'EMAIL_DELIVERY_HASH_KEY_UNAVAILABLE' },
    });
  });

  it('rejects non-historical or out-of-Int32 webhook hash-key versions', async () => {
    const signed = signedEvent('msg_invalid_hash_version', validPayload());
    transactionClient.emailDeliveryEvent.create.mockRejectedValue(
      Object.assign(new Error('duplicate'), { code: 'P2002' }),
    );
    prisma.emailDeliveryEvent.findUnique.mockResolvedValue({
      id: 'existing-event',
      payloadHash: webhookPayloadHash(signed.rawBody, 1, HASH_KEY),
      metadata: { schemaVersion: 1, hashVersion: 1, source: 'resend_webhook' },
    });

    config.get.mockImplementation((name: string) => {
      if (name === 'EMAIL_DELIVERY_HASH_KEY') return ROTATED_HASH_KEY;
      if (name === 'EMAIL_DELIVERY_HASH_KEY_VERSION') return '2';
      if (name === 'EMAIL_DELIVERY_HASH_PREVIOUS_KEYS')
        return JSON.stringify({ 1: HASH_KEY, 3: HASH_KEY });
      if (name === 'NODE_ENV') return 'production';
      return undefined;
    });
    await expect(
      service.ingest(signed.rawBody, signed.headers),
    ).rejects.toMatchObject({
      response: { code: 'EMAIL_DELIVERY_HASH_KEY_UNAVAILABLE' },
    });

    config.get.mockImplementation((name: string) => {
      if (name === 'EMAIL_DELIVERY_HASH_KEY') return ROTATED_HASH_KEY;
      if (name === 'EMAIL_DELIVERY_HASH_KEY_VERSION') return '2147483648';
      if (name === 'NODE_ENV') return 'production';
      return undefined;
    });
    await expect(
      service.ingest(signed.rawBody, signed.headers),
    ).rejects.toMatchObject({
      response: { code: 'EMAIL_DELIVERY_HASH_KEY_UNAVAILABLE' },
    });
  });

  it('propagates an unrelated P2002 when no exact event exists', async () => {
    const signed = signedEvent('msg_unrelated_unique', validPayload());
    const uniqueError = Object.assign(new Error('unique conflict'), {
      code: 'P2002',
    });
    transactionClient.emailDeliveryEvent.create.mockRejectedValue(uniqueError);
    prisma.emailDeliveryEvent.findUnique.mockResolvedValue(null);

    await expect(service.ingest(signed.rawBody, signed.headers)).rejects.toBe(
      uniqueError,
    );
  });

  it('does not regress a terminal bounced delivery on a late delivered event', async () => {
    const signed = signedEvent('msg_late_delivered', validPayload());
    transactionClient.emailDelivery.findUnique.mockResolvedValue({
      id: 'delivery-terminal',
    });
    transactionClient.emailDelivery.updateMany.mockImplementation(
      ({ where }: { where: { status: { in: EmailDeliveryStatus[] } } }) =>
        Promise.resolve({
          count: where.status.in.includes(EmailDeliveryStatus.BOUNCED) ? 1 : 0,
        }),
    );

    await expect(
      service.ingest(signed.rawBody, signed.headers),
    ).resolves.toEqual({ received: true, duplicate: false, applied: false });
    expect(transactionClient.emailDelivery.updateMany).toHaveBeenCalledTimes(1);
    expect(
      transactionClient.emailDelivery.updateMany.mock.calls[0][0].where.status
        .in,
    ).not.toContain(EmailDeliveryStatus.BOUNCED);
    expect(transactionClient.outboxEvent.create).not.toHaveBeenCalled();
    expect(
      transactionClient.emailDeliveryEvent.updateMany,
    ).toHaveBeenCalledWith({
      where: { id: 'stored-event-1', processedAt: null },
      data: {
        deliveryId: 'delivery-terminal',
        processedAt: expect.any(Date),
      },
    });
  });

  it('uses the status-independent webhook secret resolver', async () => {
    const signed = signedEvent('msg_disabled_integration', validPayload());
    transactionClient.emailDelivery.findUnique.mockResolvedValue(null);

    await expect(
      service.ingest(signed.rawBody, signed.headers),
    ).resolves.toMatchObject({ received: true, duplicate: false });
    expect(integrations.resendWebhookSecrets).toHaveBeenCalledTimes(1);
  });

  it('rejects missing raw bytes before secret resolution and persistence', async () => {
    await expect(
      service.ingest(undefined, {
        svixId: 'msg_missing_body',
        svixTimestamp: '1',
        svixSignature: 'v1,signature',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(integrations.resendWebhookSecrets).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects missing signature headers before secret resolution', async () => {
    await expect(
      service.ingest(Buffer.from('{}'), {
        svixId: undefined,
        svixTimestamp: undefined,
        svixSignature: undefined,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(integrations.resendWebhookSecrets).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects a recognized lifecycle event without data.email_id before persistence', async () => {
    const signed = signedEvent('msg_missing_email_id', {
      type: 'email.delivered',
      created_at: '2026-10-18T11:00:00.000Z',
      data: {},
    });

    await expect(
      service.ingest(signed.rawBody, signed.headers),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects an event timestamp more than five minutes in the future', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-18T12:00:00.000Z'));
    const signed = signedEvent('msg_future_event', {
      type: 'email.delivered',
      created_at: '2026-10-18T12:05:00.001Z',
      data: { email_id: 'email_future' },
    });

    await expect(
      service.ingest(signed.rawBody, signed.headers),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('records and completes an unknown signed event without an email id', async () => {
    const signed = signedEvent('msg_unknown_event', {
      type: 'email.future_event',
      created_at: '2026-10-18T11:00:00.000Z',
      data: { to: ['private@example.com'] },
    });

    await expect(
      service.ingest(signed.rawBody, signed.headers),
    ).resolves.toEqual({ received: true, duplicate: false, applied: false });
    expect(transactionClient.emailDeliveryEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: 'email.future_event',
          status: null,
          providerMessageId: null,
        }),
      }),
    );
    expect(transactionClient.emailDelivery.updateMany).not.toHaveBeenCalled();
    expect(transactionClient.outboxEvent.create).not.toHaveBeenCalled();
    expect(transactionClient.emailDeliveryEvent.update).toHaveBeenCalledWith({
      where: { id: 'stored-event-1' },
      data: { processedAt: expect.any(Date) },
    });
    expect(
      transactionClient.emailDeliveryEvent.updateMany,
    ).not.toHaveBeenCalled();
  });

  it('completes an unknown signed event even when it contains an email id', async () => {
    const signed = signedEvent('msg_unknown_event_with_id', {
      type: 'email.future_event',
      created_at: '2026-10-18T11:00:00.000Z',
      data: { email_id: 'unknown-email-id' },
    });

    await expect(
      service.ingest(signed.rawBody, signed.headers),
    ).resolves.toEqual({ received: true, duplicate: false, applied: false });
    expect(transactionClient.emailDeliveryEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: 'email.future_event',
          status: null,
          providerMessageId: 'unknown-email-id',
        }),
      }),
    );
    expect(transactionClient.$executeRaw).not.toHaveBeenCalled();
    expect(transactionClient.emailDelivery.findUnique).not.toHaveBeenCalled();
    expect(transactionClient.emailDeliveryEvent.update).toHaveBeenCalledWith({
      where: { id: 'stored-event-1' },
      data: { processedAt: expect.any(Date) },
    });
    expect(transactionClient.emailDelivery.updateMany).not.toHaveBeenCalled();
    expect(transactionClient.outboxEvent.create).not.toHaveBeenCalled();
  });

  it('propagates database errors so Resend retries the delivery', async () => {
    const signed = signedEvent('msg_database_failure', validPayload());
    const databaseError = new Error('database unavailable');
    transactionClient.emailDeliveryEvent.create.mockRejectedValue(
      databaseError,
    );

    await expect(service.ingest(signed.rawBody, signed.headers)).rejects.toBe(
      databaseError,
    );
  });
});

function createTransactionClient() {
  return {
    emailDeliveryEvent: {
      create: jest.fn().mockResolvedValue({ id: 'stored-event-1' }),
      update: jest.fn().mockResolvedValue({ id: 'stored-event-1' }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    emailDelivery: {
      findUnique: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    outboxEvent: {
      create: jest.fn().mockResolvedValue({ id: 'outbox-1' }),
    },
    $executeRaw: jest.fn().mockResolvedValue(1),
  };
}

function validPayload() {
  return {
    type: 'email.delivered',
    created_at: '2026-10-18T10:15:30.000Z',
    data: { email_id: 'email_123' },
  };
}

function signedEvent(eventId: string, payload: Record<string, unknown>) {
  const rawBody = Buffer.from(JSON.stringify(payload));
  const timestamp = new Date();
  const signature = new Webhook(SECRET).sign(eventId, timestamp, rawBody);
  return {
    rawBody,
    timestamp,
    headers: {
      svixId: eventId,
      svixTimestamp: Math.floor(timestamp.getTime() / 1_000).toString(),
      svixSignature: signature,
    },
  };
}

function webhookPayloadHash(
  rawBody: Buffer,
  version: number,
  key: string,
): string {
  return createHmac('sha256', Buffer.from(key, 'hex'))
    .update(`email-delivery:v${version}:resend-webhook-payload\0`, 'utf8')
    .update(rawBody)
    .digest('hex');
}
