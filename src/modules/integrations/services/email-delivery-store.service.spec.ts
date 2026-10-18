/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call */
import { createHmac } from 'node:crypto';
import { EmailDeliveryProvider, EmailDeliveryStatus } from '@prisma/client';
import {
  EmailDeliveryStoreError,
  EmailDeliveryStoreService,
} from '@/modules/integrations/services/email-delivery-store.service';

const LEASE = '11111111-1111-4111-8111-111111111111';
const CURRENT_KEY = 'ab'.repeat(32);
const PREVIOUS_KEY = 'cd'.repeat(32);
const DB_LEASE_EXPIRY = new Date('2026-10-18T10:05:00.000Z');

describe('EmailDeliveryStoreService', () => {
  it('creates a provider-pinned HMAC ledger row with a DB-clock lease', async () => {
    const { service, emailDelivery, queryRaw } = setup();
    emailDelivery.findUnique.mockResolvedValueOnce(null);
    queryRaw.mockResolvedValueOnce([
      record({ leaseToken: LEASE, leaseExpiresAt: DB_LEASE_EXPIRY }),
    ]);

    const result = await service.beginAttempt(input());

    expect(result).toMatchObject({
      deliveryId: 'delivery-1',
      provider: EmailDeliveryProvider.RESEND,
      status: EmailDeliveryStatus.PENDING,
      configurationVersion: 4,
      shouldSend: true,
      leaseToken: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      ),
      leaseExpiresAt: DB_LEASE_EXPIRY,
    });
    const query = queryRaw.mock.calls[0][0];
    expect(sqlText(query)).toContain('CURRENT_TIMESTAMP');
    expect(sqlText(query)).toContain("INTERVAL '5 minutes'");
    expect(query.values).not.toContainEqual(expect.any(Date));
    expect(query.values).toContain(1);
    expect(query.values.filter(isHash)).toHaveLength(2);
    const persistedParameters = JSON.stringify(query.values);
    expect(persistedParameters).not.toContain('Patient@Example.com');
    expect(persistedParameters).not.toContain('patient@example.com');
    expect(persistedParameters).not.toContain('Private appointment body');
    expect(persistedParameters).not.toContain('SUPPORT@smartcare.example');
  });

  it('inspects terminal work without resolving or supplying a provider', async () => {
    const { service, emailDelivery, queryRaw } = setup();
    emailDelivery.findUnique.mockResolvedValueOnce(
      record({
        status: EmailDeliveryStatus.DELIVERED,
        providerMessageId: 'resend-message-1',
      }),
    );

    await expect(service.inspect(semanticInput())).resolves.toEqual({
      found: true,
      deliveryId: 'delivery-1',
      provider: EmailDeliveryProvider.RESEND,
      status: EmailDeliveryStatus.DELIVERED,
      configurationVersion: 4,
      providerMessageId: 'resend-message-1',
    });
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('returns a provider-independent miss and rejects semantic key reuse', async () => {
    const missing = setup();
    missing.emailDelivery.findUnique.mockResolvedValueOnce(null);
    await expect(missing.service.inspect(semanticInput())).resolves.toEqual({
      found: false,
    });

    const mismatch = setup();
    mismatch.emailDelivery.findUnique.mockResolvedValueOnce(
      record({ payloadHash: '0'.repeat(64) }),
    );
    await expect(
      mismatch.service.inspect(semanticInput()),
    ).rejects.toMatchObject({ code: 'email_delivery_payload_mismatch' });
  });

  it('verifies retained rows with their stored HMAC version during key rotation', async () => {
    const { service, emailDelivery } = setup({
      hashVersion: 2,
      hashKey: CURRENT_KEY,
      previousKeys: JSON.stringify({ 1: PREVIOUS_KEY }),
    });
    emailDelivery.findUnique.mockResolvedValueOnce(
      record({
        hashVersion: 1,
        payloadHash: semanticHash(PREVIOUS_KEY, 1),
      }),
    );

    await expect(service.inspect(semanticInput())).resolves.toMatchObject({
      found: true,
      status: EmailDeliveryStatus.PENDING,
    });
  });

  it('fails closed when a retained row hash version has no configured key', async () => {
    const { service, emailDelivery } = setup({ hashVersion: 2 });
    emailDelivery.findUnique.mockResolvedValueOnce(
      record({ hashVersion: 1, payloadHash: semanticHash(PREVIOUS_KEY, 1) }),
    );

    await expect(service.inspect(semanticInput())).rejects.toMatchObject({
      code: 'email_delivery_hash_version_unavailable',
    });
  });

  it('rejects non-historical or out-of-Int32 hash-key versions', async () => {
    const future = setup({
      hashVersion: 2,
      previousKeys: JSON.stringify({ 3: PREVIOUS_KEY }),
    });
    future.emailDelivery.findUnique.mockResolvedValueOnce(
      record({ hashVersion: 1, payloadHash: semanticHash(PREVIOUS_KEY, 1) }),
    );
    await expect(future.service.inspect(semanticInput())).rejects.toMatchObject(
      { code: 'email_delivery_hash_keyring_invalid' },
    );

    const oversized = setup({ hashVersion: 2_147_483_648 });
    oversized.emailDelivery.findUnique.mockResolvedValueOnce(null);
    await expect(oversized.service.beginAttempt(input())).rejects.toMatchObject(
      { code: 'email_delivery_hash_version_invalid' },
    );
  });

  it('writes new rows with the current positive HMAC version', async () => {
    const { service, emailDelivery, queryRaw } = setup({ hashVersion: 2 });
    emailDelivery.findUnique.mockResolvedValueOnce(null);
    queryRaw.mockResolvedValueOnce([
      record({
        hashVersion: 2,
        payloadHash: semanticHash(CURRENT_KEY, 2),
        leaseExpiresAt: DB_LEASE_EXPIRY,
      }),
    ]);

    await service.beginAttempt(input());

    expect(queryRaw.mock.calls[0][0].values).toContain(2);
    expect(queryRaw.mock.calls[0][0].values).toContain(
      semanticHash(CURRENT_KEY, 2),
    );
  });

  it('pins an existing idempotency key to its original provider', async () => {
    const { service, emailDelivery } = setup();
    emailDelivery.findUnique.mockResolvedValueOnce(
      record({ provider: EmailDeliveryProvider.SMTP }),
    );

    await expect(service.beginAttempt(input())).rejects.toMatchObject({
      code: 'email_delivery_provider_mismatch',
      retryable: false,
    });
  });

  it('uses an atomic DB-clock CAS when reclaiming a PENDING lease', async () => {
    const { service, emailDelivery, queryRaw } = setup();
    emailDelivery.findUnique.mockResolvedValueOnce(record());
    queryRaw.mockResolvedValueOnce([
      record({ leaseToken: LEASE, leaseExpiresAt: DB_LEASE_EXPIRY }),
    ]);

    await expect(service.beginAttempt(input())).resolves.toMatchObject({
      shouldSend: true,
      status: EmailDeliveryStatus.PENDING,
      leaseExpiresAt: DB_LEASE_EXPIRY,
    });
    const sql = sqlText(queryRaw.mock.calls[0][0]);
    expect(sql).toContain('"leaseExpiresAt" <= CURRENT_TIMESTAMP');
    expect(sql).toContain('"attempts" = "attempts" + 1');
    expect(queryRaw.mock.calls[0][0].values).not.toContainEqual(
      expect.any(Date),
    );
  });

  it('does not grant a second PENDING lease when the CAS loses a race', async () => {
    const { service, emailDelivery, queryRaw } = setup();
    emailDelivery.findUnique
      .mockResolvedValueOnce(record())
      .mockResolvedValueOnce(record({ leaseToken: LEASE }));
    queryRaw.mockResolvedValueOnce([]);

    await expect(service.beginAttempt(input())).resolves.toMatchObject({
      shouldSend: false,
      status: EmailDeliveryStatus.PENDING,
    });
  });

  it('recovers BLOCKED only with a newer material configuration', async () => {
    const same = setup();
    same.emailDelivery.findUnique.mockResolvedValueOnce(
      record({ status: EmailDeliveryStatus.BLOCKED }),
    );
    await expect(same.service.beginAttempt(input())).resolves.toMatchObject({
      shouldSend: false,
      status: EmailDeliveryStatus.BLOCKED,
    });
    expect(same.queryRaw).not.toHaveBeenCalled();

    const newer = setup();
    newer.emailDelivery.findUnique.mockResolvedValueOnce(
      record({ status: EmailDeliveryStatus.BLOCKED }),
    );
    newer.queryRaw.mockResolvedValueOnce([
      record({
        status: EmailDeliveryStatus.PENDING,
        configurationVersion: 5,
        leaseExpiresAt: DB_LEASE_EXPIRY,
      }),
    ]);
    await expect(
      newer.service.beginAttempt({ ...input(), configurationVersion: 5 }),
    ).resolves.toMatchObject({
      shouldSend: true,
      status: EmailDeliveryStatus.PENDING,
      configurationVersion: 5,
    });
    expect(sqlText(newer.queryRaw.mock.calls[0][0])).toContain(
      '"configurationVersion" <',
    );
  });

  it('keeps PENDING and DISPATCHING pinned to the exact configuration', async () => {
    for (const status of [
      EmailDeliveryStatus.PENDING,
      EmailDeliveryStatus.DISPATCHING,
    ]) {
      const { service, emailDelivery, queryRaw } = setup();
      emailDelivery.findUnique.mockResolvedValueOnce(record({ status }));
      await expect(
        service.beginAttempt({ ...input(), configurationVersion: 5 }),
      ).rejects.toMatchObject({
        code: 'email_delivery_configuration_mismatch',
      });
      expect(queryRaw).not.toHaveBeenCalled();
    }
  });

  it('moves an expired SMTP dispatch to UNCERTAIN instead of resending', async () => {
    const { service, emailDelivery, queryRaw } = setup();
    emailDelivery.findUnique.mockResolvedValueOnce(
      record({
        provider: EmailDeliveryProvider.SMTP,
        status: EmailDeliveryStatus.DISPATCHING,
        dispatchStartedAt: new Date('2026-10-18T09:00:00Z'),
      }),
    );
    queryRaw.mockResolvedValueOnce([
      record({
        provider: EmailDeliveryProvider.SMTP,
        status: EmailDeliveryStatus.UNCERTAIN,
        uncertainAt: new Date('2026-10-18T10:00:00Z'),
      }),
    ]);

    await expect(
      service.beginAttempt({
        ...input(),
        provider: EmailDeliveryProvider.SMTP,
      }),
    ).resolves.toMatchObject({
      shouldSend: false,
      status: EmailDeliveryStatus.UNCERTAIN,
    });
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(sqlText(queryRaw.mock.calls[0][0])).toContain(
      '\'UNCERTAIN\'::"EmailDeliveryStatus"',
    );
  });

  it('reclaims Resend DISPATCHING only inside its conservative idempotency window', async () => {
    const { service, emailDelivery, queryRaw } = setup();
    emailDelivery.findUnique.mockResolvedValueOnce(
      record({
        status: EmailDeliveryStatus.DISPATCHING,
        dispatchStartedAt: new Date('2026-10-18T09:00:00Z'),
        idempotencyExpiresAt: new Date('2026-10-19T08:00:00Z'),
      }),
    );
    queryRaw.mockResolvedValueOnce([
      record({
        status: EmailDeliveryStatus.DISPATCHING,
        leaseToken: LEASE,
        leaseExpiresAt: DB_LEASE_EXPIRY,
        dispatchStartedAt: new Date('2026-10-18T09:00:00Z'),
        idempotencyExpiresAt: new Date('2026-10-19T08:00:00Z'),
      }),
    ]);

    await expect(service.beginAttempt(input())).resolves.toMatchObject({
      shouldSend: true,
      status: EmailDeliveryStatus.DISPATCHING,
    });
    expect(sqlText(queryRaw.mock.calls[0][0])).toContain(
      '"idempotencyExpiresAt" > CURRENT_TIMESTAMP',
    );
  });

  it('moves Resend DISPATCHING to UNCERTAIN after the safe retry window', async () => {
    const { service, emailDelivery, queryRaw } = setup();
    emailDelivery.findUnique.mockResolvedValueOnce(
      record({
        status: EmailDeliveryStatus.DISPATCHING,
        dispatchStartedAt: new Date('2026-10-17T09:00:00Z'),
        idempotencyExpiresAt: new Date('2026-10-18T08:00:00Z'),
      }),
    );
    queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([
      record({
        status: EmailDeliveryStatus.UNCERTAIN,
        uncertainAt: new Date('2026-10-18T10:00:00Z'),
      }),
    ]);

    await expect(service.beginAttempt(input())).resolves.toMatchObject({
      shouldSend: false,
      status: EmailDeliveryStatus.UNCERTAIN,
    });
    expect(sqlText(queryRaw.mock.calls[1][0])).toContain(
      '"idempotencyExpiresAt" <= CURRENT_TIMESTAMP',
    );
  });

  it('atomically marks the dispatch boundary and starts a 23-hour Resend window', async () => {
    const { service, queryRaw } = setup();
    queryRaw.mockResolvedValueOnce([
      record({
        status: EmailDeliveryStatus.DISPATCHING,
        leaseToken: LEASE,
        dispatchStartedAt: new Date('2026-10-18T10:00:00Z'),
        idempotencyExpiresAt: new Date('2026-10-19T09:00:00Z'),
      }),
    ]);

    await expect(
      service.markDispatchStarted('delivery-1', LEASE),
    ).resolves.toMatchObject({
      applied: true,
      status: EmailDeliveryStatus.DISPATCHING,
    });
    const query = queryRaw.mock.calls[0][0];
    expect(sqlText(query)).toContain("INTERVAL '23 hours'");
    expect(sqlText(query)).toContain('"leaseExpiresAt" > CURRENT_TIMESTAMP');
    expect(query.values).not.toContainEqual(expect.any(Date));
  });

  it('marks ambiguous SMTP as UNCERTAIN but leaves Resend DISPATCHING', async () => {
    const smtp = setup();
    smtp.queryRaw.mockResolvedValueOnce([
      record({
        provider: EmailDeliveryProvider.SMTP,
        status: EmailDeliveryStatus.UNCERTAIN,
      }),
    ]);
    await expect(
      smtp.service.markAmbiguousFailure('delivery-1', LEASE, 'smtp_timeout'),
    ).resolves.toMatchObject({
      applied: true,
      status: EmailDeliveryStatus.UNCERTAIN,
    });

    const resend = setup();
    resend.queryRaw.mockResolvedValueOnce([
      record({ status: EmailDeliveryStatus.DISPATCHING }),
    ]);
    await expect(
      resend.service.markAmbiguousFailure(
        'delivery-1',
        LEASE,
        'resend_timeout',
      ),
    ).resolves.toMatchObject({
      applied: true,
      status: EmailDeliveryStatus.DISPATCHING,
    });
    expect(sqlText(resend.queryRaw.mock.calls[0][0])).toContain(
      'CURRENT_TIMESTAMP',
    );
  });

  it('resets a definitively rejected DISPATCHING call to safely retryable PENDING', async () => {
    const { service, emailDelivery } = setup();
    emailDelivery.updateMany.mockResolvedValueOnce({ count: 1 });
    emailDelivery.findUnique.mockResolvedValueOnce(
      record({ status: EmailDeliveryStatus.PENDING }),
    );

    await expect(
      service.markRetryableFailure('delivery-1', LEASE, 'resend_rate_limited'),
    ).resolves.toMatchObject({
      applied: true,
      status: EmailDeliveryStatus.PENDING,
    });
    expect(emailDelivery.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'delivery-1',
        status: {
          in: [EmailDeliveryStatus.PENDING, EmailDeliveryStatus.DISPATCHING],
        },
        leaseToken: LEASE,
      },
      data: expect.objectContaining({
        status: EmailDeliveryStatus.PENDING,
        dispatchStartedAt: null,
        idempotencyExpiresAt: null,
        leaseToken: null,
        leaseExpiresAt: null,
      }),
    });
  });

  it('applies configuration and permanent outcomes from DISPATCHING', async () => {
    const blocked = setup();
    blocked.emailDelivery.updateMany.mockResolvedValueOnce({ count: 1 });
    blocked.emailDelivery.findUnique.mockResolvedValueOnce(
      record({ status: EmailDeliveryStatus.BLOCKED }),
    );
    await expect(
      blocked.service.markConfigurationFailure(
        'delivery-1',
        LEASE,
        'invalid_api_key',
      ),
    ).resolves.toMatchObject({ applied: true, status: 'BLOCKED' });

    const failed = setup();
    failed.emailDelivery.updateMany.mockResolvedValueOnce({ count: 1 });
    failed.emailDelivery.findUnique.mockResolvedValueOnce(
      record({ status: EmailDeliveryStatus.FAILED }),
    );
    await expect(
      failed.service.markPermanentFailure(
        'delivery-1',
        LEASE,
        'invalid_recipient',
      ),
    ).resolves.toMatchObject({ applied: true, status: 'FAILED' });
  });

  it('accepts only DISPATCHING, binds the provider id, and reconciles early events', async () => {
    const { service, emailDelivery, lifecycle } = setup();
    emailDelivery.findUnique
      .mockResolvedValueOnce(
        record({ status: EmailDeliveryStatus.DISPATCHING, leaseToken: LEASE }),
      )
      .mockResolvedValueOnce(
        record({
          status: EmailDeliveryStatus.DELIVERED,
          providerMessageId: 'resend-message-1',
        }),
      );
    emailDelivery.updateMany.mockResolvedValueOnce({ count: 1 });
    lifecycle.reconcileUnprocessedEvents.mockResolvedValueOnce(1);

    await expect(
      service.markAccepted('delivery-1', LEASE, 'resend-message-1'),
    ).resolves.toMatchObject({
      applied: true,
      status: EmailDeliveryStatus.DELIVERED,
      providerMessageId: 'resend-message-1',
    });
    expect(emailDelivery.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: EmailDeliveryStatus.DISPATCHING,
          leaseToken: LEASE,
        }),
      }),
    );
    expect(lifecycle.lockProviderMessage).toHaveBeenCalled();
    expect(lifecycle.reconcileUnprocessedEvents).toHaveBeenCalled();
  });

  it('rejects bulk recipients before touching the ledger', async () => {
    const { service, emailDelivery } = setup();
    await expect(
      service.inspect({
        ...semanticInput(),
        payload: { ...semanticInput().payload, to: 'a@test.dev,b@test.dev' },
      }),
    ).rejects.toMatchObject({
      code: 'email_delivery_recipient_must_be_single',
    });
    expect(emailDelivery.findUnique).not.toHaveBeenCalled();
  });

  it('fails closed in production without the current HMAC key', async () => {
    const { prisma, lifecycle } = setup();
    const service = new EmailDeliveryStoreService(
      prisma as never,
      lifecycle as never,
      {
        get: jest.fn((name: string) =>
          name === 'NODE_ENV' ? 'production' : undefined,
        ),
      } as never,
    );

    await expect(service.beginAttempt(input())).rejects.toBeInstanceOf(
      EmailDeliveryStoreError,
    );
    await expect(service.beginAttempt(input())).rejects.toMatchObject({
      code: 'email_delivery_hash_key_unavailable',
    });
  });
});

function input() {
  return {
    provider: EmailDeliveryProvider.RESEND,
    configurationVersion: 4,
    idempotencyKey: 'appointment:123:confirmed',
    messageType: 'appointment.confirmed',
    payload: {
      from: 'SmartCare <noreply@smartcare.example>',
      to: 'Patient@Example.com',
      subject: 'Appointment confirmed',
      text: 'Private appointment body',
      html: '<p>Private appointment body</p>',
      reply_to: 'SUPPORT@smartcare.example',
    },
  };
}

function semanticInput() {
  const full = input();
  return {
    idempotencyKey: full.idempotencyKey,
    messageType: full.messageType,
    payload: {
      to: full.payload.to,
      subject: full.payload.subject,
      text: full.payload.text,
      html: full.payload.html,
    },
  };
}

function semanticHash(key: string, version: number): string {
  const canonical = JSON.stringify({
    messageType: 'appointment.confirmed',
    to: 'patient@example.com',
    subject: 'Appointment confirmed',
    text: 'Private appointment body',
    html: '<p>Private appointment body</p>',
  });
  return createHmac('sha256', Buffer.from(key, 'hex'))
    .update(`email-delivery:v${version}:payload\0`, 'utf8')
    .update(canonical, 'utf8')
    .digest('hex');
}

function setup(
  options: {
    hashVersion?: number;
    hashKey?: string;
    previousKeys?: string;
  } = {},
) {
  const emailDelivery = {
    findUnique: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ count: 0 }),
  };
  const queryRaw = jest.fn().mockResolvedValue([]);
  const transactionClient = {
    emailDelivery,
    emailDeliveryEvent: {
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    outboxEvent: { create: jest.fn() },
    $queryRaw: queryRaw,
    $executeRaw: jest.fn().mockResolvedValue(1),
  };
  const prisma = {
    ...transactionClient,
    $transaction: jest.fn(
      async (operation: (tx: typeof transactionClient) => Promise<unknown>) =>
        operation(transactionClient),
    ),
  };
  const lifecycle = {
    lockProviderMessage: jest.fn().mockResolvedValue(undefined),
    reconcileUnprocessedEvents: jest.fn().mockResolvedValue(0),
  };
  const configValues: Record<string, string> = {
    EMAIL_DELIVERY_HASH_KEY: options.hashKey ?? CURRENT_KEY,
    EMAIL_DELIVERY_HASH_KEY_VERSION: String(options.hashVersion ?? 1),
    NODE_ENV: 'test',
    ...(options.previousKeys
      ? { EMAIL_DELIVERY_HASH_PREVIOUS_KEYS: options.previousKeys }
      : {}),
  };
  const config = {
    get: jest.fn((name: string) => configValues[name]),
  };
  return {
    prisma,
    emailDelivery,
    queryRaw,
    lifecycle,
    service: new EmailDeliveryStoreService(
      prisma as never,
      lifecycle as never,
      config as never,
    ),
  };
}

function record(overrides: Record<string, unknown> = {}) {
  return {
    id: 'delivery-1',
    provider: EmailDeliveryProvider.RESEND,
    status: EmailDeliveryStatus.PENDING,
    payloadHash: semanticHash(CURRENT_KEY, 1),
    hashVersion: 1,
    configurationVersion: 4,
    providerMessageId: null,
    leaseToken: null,
    leaseExpiresAt: null,
    dispatchStartedAt: null,
    idempotencyExpiresAt: null,
    uncertainAt: null,
    ...overrides,
  };
}

function sqlText(query: { strings?: readonly string[] }): string {
  return query.strings?.join('?') ?? '';
}

function isHash(value: unknown): boolean {
  return typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value);
}
