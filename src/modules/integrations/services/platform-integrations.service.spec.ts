import { ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  PlatformIntegrationKind,
  PlatformIntegrationStatus,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { IntegrationCredentialVaultService } from '@/modules/integrations/services/integration-credential-vault.service';
import { PlatformIntegrationsService } from '@/modules/integrations/services/platform-integrations.service';

const actor = { id: 'actor-1' } as AuthenticatedUser;

describe('PlatformIntegrationsService mail delivery resolution', () => {
  it('uses the uniquely selected active SMTP integration with its material configuration version', async () => {
    const { service, prisma, vault } = setup();
    prisma.platformIntegration.findMany.mockResolvedValue([
      integration(PlatformIntegrationKind.SMTP, {
        status: PlatformIntegrationStatus.ACTIVE,
        activeSlot: 'MAIL_DELIVERY',
        configurationVersion: 37,
      }),
    ]);
    vault.decrypt.mockReturnValue({ username: 'resend', password: 'secret' });

    await expect(service.smtp()).resolves.toEqual({
      configurationVersion: 37,
      host: 'smtp.resend.com',
      port: 587,
      secure: false,
      requireTls: true,
      from: 'SmartWeb <no-reply@notify.example.com>',
      username: 'resend',
      password: 'secret',
    });
  });

  it('resolves first-class Resend credentials with its material configuration version and without an admin URL', async () => {
    const { service, prisma, vault } = setup();
    prisma.platformIntegration.findMany.mockResolvedValue([
      integration(PlatformIntegrationKind.RESEND, {
        status: PlatformIntegrationStatus.ACTIVE,
        activeSlot: 'MAIL_DELIVERY',
        configurationVersion: 41,
      }),
    ]);
    vault.decrypt.mockReturnValue({
      apiKey: 're_1234567890abcdefghijklmnop',
      webhookSecret: 'whsec_1234567890abcdef',
    });

    await expect(service.mailDelivery()).resolves.toEqual({
      provider: 'RESEND',
      configurationVersion: 41,
      from: 'SmartWeb <no-reply@notify.example.com>',
      replyTo: 'support@notify.example.com',
      apiKey: 're_1234567890abcdefghijklmnop',
      webhookSecret: 'whsec_1234567890abcdef',
    });
    await expect(service.smtp()).resolves.toBeUndefined();
  });

  it.each([
    PlatformIntegrationStatus.DISABLED,
    PlatformIntegrationStatus.ERROR,
  ])('fails closed when DB SMTP is %s', async (status) => {
    const { service, prisma, config, vault } = setup();
    prisma.platformIntegration.findMany.mockResolvedValue([
      integration(PlatformIntegrationKind.SMTP, { status }),
    ]);

    await expect(service.mailDelivery()).resolves.toBeUndefined();
    expect(config.getOrThrow).not.toHaveBeenCalled();
    expect(vault.decrypt).not.toHaveBeenCalled();
  });

  it('keeps environment SMTP available for a lone Resend draft', async () => {
    const { service, prisma } = setup();
    prisma.platformIntegration.findMany.mockResolvedValue([
      integration(PlatformIntegrationKind.RESEND),
    ]);

    const delivery = await service.mailDelivery();

    expect(delivery).toEqual({
      provider: 'SMTP',
      configurationVersion: delivery?.configurationVersion,
      host: 'smtp.env.example.com',
      port: 587,
      secure: false,
      requireTls: true,
      from: 'SmartWeb <sender@example.com>',
      username: 'env-user',
      password: 'env-password',
    });
    expect(typeof delivery?.configurationVersion).toBe('number');
  });

  it('does not use environment SMTP once Resend was disabled', async () => {
    const { service, prisma, config } = setup();
    prisma.platformIntegration.findMany.mockResolvedValue([
      integration(PlatformIntegrationKind.RESEND, {
        status: PlatformIntegrationStatus.DISABLED,
      }),
    ]);

    await expect(service.mailDelivery()).resolves.toBeUndefined();
    expect(config.getOrThrow).not.toHaveBeenCalled();
  });

  it('fails closed when the selected Resend credentials are incomplete', async () => {
    const { service, prisma, config, vault } = setup();
    prisma.platformIntegration.findMany.mockResolvedValue([
      integration(PlatformIntegrationKind.RESEND, {
        status: PlatformIntegrationStatus.ACTIVE,
        activeSlot: 'MAIL_DELIVERY',
      }),
    ]);
    vault.decrypt.mockReturnValue({ webhookSecret: 'whsec_only' });

    await expect(service.mailDelivery()).rejects.toMatchObject({
      response: { code: 'PLATFORM_INTEGRATION_NOT_CONFIGURED' },
    });
    expect(config.getOrThrow).not.toHaveBeenCalled();
  });

  it('treats even a draft DB SMTP row as authoritative', async () => {
    const { service, prisma, config } = setup();
    prisma.platformIntegration.findMany.mockResolvedValue([
      integration(PlatformIntegrationKind.SMTP),
    ]);

    await expect(service.mailDelivery()).resolves.toBeUndefined();
    expect(config.getOrThrow).not.toHaveBeenCalled();
  });

  it('fails closed for multiple ACTIVE rows', async () => {
    const { service, prisma, vault } = setup();
    prisma.platformIntegration.findMany.mockResolvedValue([
      integration(PlatformIntegrationKind.SMTP, {
        status: PlatformIntegrationStatus.ACTIVE,
        activeSlot: 'MAIL_DELIVERY',
      }),
      integration(PlatformIntegrationKind.RESEND, {
        status: PlatformIntegrationStatus.ACTIVE,
      }),
    ]);

    await expect(service.mailDelivery()).resolves.toBeUndefined();
    expect(vault.decrypt).not.toHaveBeenCalled();
  });

  it('fails closed for a foreign active slot', async () => {
    const { service, prisma } = setup();
    prisma.platformIntegration.findMany.mockResolvedValue([
      integration(PlatformIntegrationKind.RESEND, {
        status: PlatformIntegrationStatus.ACTIVE,
        activeSlot: 'UNEXPECTED_SLOT',
      }),
    ]);

    await expect(service.mailDelivery()).resolves.toBeUndefined();
  });

  it('fails closed if a non-mail integration corruptly claims MAIL_DELIVERY', async () => {
    const { service, prisma, config } = setup();
    prisma.platformIntegration.findMany.mockResolvedValue([
      integration(PlatformIntegrationKind.GOOGLE_OAUTH, {
        status: PlatformIntegrationStatus.ACTIVE,
        activeSlot: 'MAIL_DELIVERY',
      }),
    ]);

    await expect(service.mailDelivery()).resolves.toBeUndefined();
    expect(config.getOrThrow).not.toHaveBeenCalled();
  });

  it('uses environment SMTP when no authoritative DB state exists', async () => {
    const { service, prisma } = setup();
    prisma.platformIntegration.findMany.mockResolvedValue([]);

    const smtp = await service.smtp();

    expect(smtp).toEqual({
      configurationVersion: smtp?.configurationVersion,
      host: 'smtp.env.example.com',
      port: 587,
      secure: false,
      requireTls: true,
      from: 'SmartWeb <sender@example.com>',
      username: 'env-user',
      password: 'env-password',
    });
    expect(typeof smtp?.configurationVersion).toBe('number');
  });

  it('uses the explicit monotonic environment SMTP configuration version', async () => {
    const first = setup();
    first.prisma.platformIntegration.findMany.mockResolvedValue([]);

    const firstResolution = await first.service.smtp();
    const repeatedResolution = await first.service.smtp();

    expect(firstResolution?.configurationVersion).toEqual(
      repeatedResolution?.configurationVersion,
    );
    expect(typeof firstResolution?.configurationVersion).toBe('number');
    expect(firstResolution?.configurationVersion).toBeGreaterThan(0);

    const changed = setup({
      SMTP_FROM: 'SmartWeb <changed-sender@example.com>',
      SMTP_CONFIGURATION_VERSION: '2',
    });
    changed.prisma.platformIntegration.findMany.mockResolvedValue([]);

    const changedResolution = await changed.service.smtp();

    expect(changedResolution?.configurationVersion).not.toBe(
      firstResolution?.configurationVersion,
    );
  });
});

describe('PlatformIntegrationsService Resend configuration', () => {
  it('rejects a blank display name before persistence', async () => {
    const { service, prisma } = setup();

    await expect(
      service.upsert('en', actor, 'RESEND', {
        displayName: '   ',
        publicConfig: { from: 'no-reply@notify.example.com' },
      }),
    ).rejects.toMatchObject({
      response: { code: 'PLATFORM_INTEGRATION_DISPLAY_NAME_INVALID' },
    });
    expect(prisma.platformIntegration.findUnique).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('exposes only webhook verification secrets even when Resend is disabled', async () => {
    const { service, prisma, vault } = setup();
    prisma.platformIntegration.findUnique.mockResolvedValue(
      integration(PlatformIntegrationKind.RESEND, {
        status: PlatformIntegrationStatus.DISABLED,
      }),
    );
    vault.decrypt.mockReturnValue({
      apiKey: 're_must-not-be-returned-1234567890',
      webhookSecret: 'whsec_verify1234567890',
    });

    await expect(service.resendWebhookSecrets()).resolves.toEqual([
      'whsec_verify1234567890',
    ]);
    expect(vault.decrypt).toHaveBeenCalledWith(
      'platform-integration:RESEND',
      expect.any(Object),
    );
  });

  it('accepts only normalized from and replyTo public fields', async () => {
    const { service, prisma, tx, vault } = setup();
    prisma.platformIntegration.findUnique.mockResolvedValue(null);
    vault.encrypt.mockReturnValue(credentialEnvelope());
    tx.platformIntegration.create.mockResolvedValue(
      integration(PlatformIntegrationKind.RESEND, {
        displayName: 'Resend Transactional',
        publicConfig: {
          from: 'SmartWeb <no-reply@notify.example.com>',
          replyTo: 'support@notify.example.com',
        },
      }),
    );

    await service.upsert('en', actor, 'resend', {
      displayName: ' Resend Transactional ',
      publicConfig: {
        from: ' SmartWeb <no-reply@notify.example.com> ',
        replyTo: ' support@notify.example.com ',
      },
      credentials: { apiKey: 're_1234567890abcdefghijklmnop' },
    });

    expect(tx.platformIntegration.create).toHaveBeenCalledWith({
      data: {
        kind: PlatformIntegrationKind.RESEND,
        displayName: 'Resend Transactional',
        publicConfig: {
          from: 'SmartWeb <no-reply@notify.example.com>',
          replyTo: 'support@notify.example.com',
        },
        ...credentialEnvelope(),
        createdBy: actor.id,
        updatedBy: actor.id,
      },
    });
  });

  it.each([
    {
      from: 'SmartWeb <no-reply@notify.example.com>\r\nBcc: thief@example.com',
    },
    { from: 'not-an-address' },
    { from: 'one@example.com, two@example.com' },
    { from: 'no-reply@notify.example.com', baseUrl: 'https://evil.example' },
    { from: 'no-reply@notify.example.com', replyTo: 'invalid' },
  ])('rejects unsafe Resend public config %#', async (publicConfig) => {
    const { service, prisma, tx } = setup();
    prisma.platformIntegration.findUnique.mockResolvedValue(null);

    await expect(
      service.upsert('en', actor, 'RESEND', {
        displayName: 'Resend',
        publicConfig,
      }),
    ).rejects.toMatchObject({
      response: { code: 'PLATFORM_INTEGRATION_CONFIG_INVALID' },
    });
    expect(tx.platformIntegration.create).not.toHaveBeenCalled();
  });

  it('merges a partial webhook secret update with the API key', async () => {
    const { service, prisma, tx, vault } = setup();
    const rotationStartedAt = Date.parse('2026-01-03T00:00:00.000Z');
    const dateNow = jest.spyOn(Date, 'now').mockReturnValue(rotationStartedAt);
    const current = integration(PlatformIntegrationKind.RESEND);
    prisma.platformIntegration.findUnique.mockResolvedValue(current);
    vault.decrypt.mockReturnValue({
      apiKey: 're_existing123456789012345678',
      webhookSecret: 'whsec_abcdefghijklmnop',
    });
    vault.encrypt.mockReturnValue(credentialEnvelope());
    tx.platformIntegration.updateMany.mockResolvedValue({ count: 1 });
    tx.platformIntegration.findUnique.mockResolvedValue({
      ...current,
      version: current.version + 1,
    });

    await service.upsert('en', actor, 'RESEND', {
      displayName: 'Resend',
      version: current.version,
      publicConfig: current.publicConfig,
      credentials: { webhookSecret: 'whsec_qrstuvwxyz012345' },
    });
    dateNow.mockRestore();

    expect(vault.encrypt).toHaveBeenCalledWith('platform-integration:RESEND', {
      apiKey: 're_existing123456789012345678',
      webhookSecret: 'whsec_qrstuvwxyz012345',
      previousWebhookSecret: 'whsec_abcdefghijklmnop',
      previousWebhookSecretExpiresAt: '2026-01-04T00:00:00.000Z',
    });
  });

  it('atomically disables an active Resend integration after a material edit', async () => {
    const { service, prisma, tx, vault, config } = setup();
    const current = integration(PlatformIntegrationKind.RESEND, {
      version: 8,
      status: PlatformIntegrationStatus.ACTIVE,
      activeSlot: 'MAIL_DELIVERY',
      lastValidatedAt: new Date('2026-01-02T00:00:00.000Z'),
    });
    const saved = {
      ...current,
      version: 9,
      status: PlatformIntegrationStatus.DISABLED,
      activeSlot: null,
      publicConfig: {
        ...current.publicConfig,
        from: 'SmartWeb <changed@notify.example.com>',
      },
      lastValidatedAt: null,
    };
    prisma.platformIntegration.findUnique.mockResolvedValue(current);
    vault.decrypt.mockReturnValue({
      apiKey: 're_1234567890abcdefghijklmnop',
      webhookSecret: 'whsec_1234567890abcdef',
    });
    tx.platformIntegration.updateMany.mockResolvedValue({ count: 1 });
    tx.platformIntegration.findUnique.mockResolvedValue(saved);

    await service.upsert('en', actor, 'RESEND', {
      displayName: current.displayName,
      version: 8,
      publicConfig: {
        from: 'SmartWeb <changed@notify.example.com>',
        replyTo: 'support@notify.example.com',
      },
    });

    expect(tx.platformIntegration.updateMany).toHaveBeenCalledWith({
      where: { id: current.id, version: 8 },
      data: {
        displayName: current.displayName,
        publicConfig: {
          from: 'SmartWeb <changed@notify.example.com>',
          replyTo: 'support@notify.example.com',
        },
        configurationVersion: { increment: 1 },
        status: PlatformIntegrationStatus.DISABLED,
        activeSlot: null,
        lastValidatedAt: null,
        lastErrorCode: null,
        version: { increment: 1 },
        updatedBy: actor.id,
      },
    });
    prisma.platformIntegration.findMany.mockResolvedValue([saved]);
    await expect(service.mailDelivery()).resolves.toBeUndefined();
    expect(config.getOrThrow).not.toHaveBeenCalled();
  });

  it('demotes active Resend when its API key changes', async () => {
    const { service, prisma, tx, vault } = setup();
    const current = integration(PlatformIntegrationKind.RESEND, {
      version: 4,
      status: PlatformIntegrationStatus.ACTIVE,
      activeSlot: 'MAIL_DELIVERY',
      lastValidatedAt: new Date('2026-01-02T00:00:00.000Z'),
    });
    prisma.platformIntegration.findUnique.mockResolvedValue(current);
    vault.decrypt.mockReturnValue({
      apiKey: 're_aaaaaaaaaaaaaaaa',
      webhookSecret: 'whsec_1234567890abcdef',
    });
    vault.encrypt.mockReturnValue(credentialEnvelope());
    tx.platformIntegration.updateMany.mockResolvedValue({ count: 1 });
    tx.platformIntegration.findUnique.mockResolvedValue({
      ...current,
      version: 5,
      status: PlatformIntegrationStatus.DISABLED,
      activeSlot: null,
      lastValidatedAt: null,
    });

    await service.upsert('en', actor, 'RESEND', {
      displayName: current.displayName,
      version: 4,
      credentials: { apiKey: 're_bbbbbbbbbbbbbbbb' },
    });

    expect(vault.encrypt).toHaveBeenCalledWith('platform-integration:RESEND', {
      apiKey: 're_bbbbbbbbbbbbbbbb',
      webhookSecret: 'whsec_1234567890abcdef',
    });
    expect(tx.platformIntegration.updateMany).toHaveBeenCalledWith({
      where: { id: current.id, version: 4 },
      data: {
        displayName: current.displayName,
        publicConfig: current.publicConfig,
        ...credentialEnvelope(),
        credentialVersion: { increment: 1 },
        configurationVersion: { increment: 1 },
        lastValidatedAt: null,
        lastErrorCode: null,
        status: PlatformIntegrationStatus.DISABLED,
        activeSlot: null,
        version: { increment: 1 },
        updatedBy: actor.id,
      },
    });
  });

  it('keeps an active validated provider live for a display-name-only edit', async () => {
    const { service, prisma, tx, vault } = setup();
    const current = integration(PlatformIntegrationKind.RESEND, {
      version: 5,
      status: PlatformIntegrationStatus.ACTIVE,
      activeSlot: 'MAIL_DELIVERY',
      lastValidatedAt: new Date('2026-01-02T00:00:00.000Z'),
    });
    prisma.platformIntegration.findUnique.mockResolvedValue(current);
    vault.decrypt.mockReturnValue({
      apiKey: 're_1234567890abcdefghijklmnop',
      webhookSecret: 'whsec_1234567890abcdef',
    });
    tx.platformIntegration.updateMany.mockResolvedValue({ count: 1 });
    tx.platformIntegration.findUnique.mockResolvedValue({
      ...current,
      displayName: 'Resend renamed',
      version: 6,
    });

    await service.upsert('en', actor, 'RESEND', {
      displayName: 'Resend renamed',
      version: 5,
    });

    const calls: unknown = tx.platformIntegration.updateMany.mock.calls;
    if (!isUnknownArray(calls) || !isUnknownArray(calls[0]))
      throw new Error('Expected update calls.');
    const update: unknown = calls[0][0];
    if (!isRecord(update) || !isRecord(update.data))
      throw new Error('Expected an update payload.');
    expect(update.where).toEqual({ id: current.id, version: 5 });
    expect(update.data).not.toHaveProperty('status');
    expect(update.data).not.toHaveProperty('activeSlot');
    expect(update.data).not.toHaveProperty('lastValidatedAt');
    expect(update.data).not.toHaveProperty('lastErrorCode');
    expect(update.data).not.toHaveProperty('configurationVersion');
    expect(vault.encrypt).not.toHaveBeenCalled();
  });

  it('requires a version for every existing integration update', async () => {
    const { service, prisma } = setup();
    prisma.platformIntegration.findUnique.mockResolvedValue(
      integration(PlatformIntegrationKind.RESEND),
    );

    await expect(
      service.upsert('en', actor, 'RESEND', {
        displayName: 'Resend renamed',
      }),
    ).rejects.toMatchObject({
      response: { code: 'PLATFORM_INTEGRATION_VERSION_CONFLICT' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects a concurrent existing-row update without audit or outbox writes', async () => {
    const { service, prisma, tx, vault } = setup();
    const current = integration(PlatformIntegrationKind.RESEND, { version: 3 });
    prisma.platformIntegration.findUnique.mockResolvedValue(current);
    vault.decrypt.mockReturnValue({
      apiKey: 're_1234567890abcdefghijklmnop',
      webhookSecret: 'whsec_1234567890abcdef',
    });
    tx.platformIntegration.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.upsert('en', actor, 'RESEND', {
        displayName: 'Lost race',
        version: 3,
      }),
    ).rejects.toMatchObject({
      response: { code: 'PLATFORM_INTEGRATION_VERSION_CONFLICT' },
    });
    expect(tx.auditLog.create).not.toHaveBeenCalled();
    expect(tx.outboxEvent.create).not.toHaveBeenCalled();
  });

  it('maps a concurrent create unique race to a sanitized version conflict', async () => {
    const { service, prisma } = setup();
    prisma.platformIntegration.findUnique.mockResolvedValue(null);
    prisma.$transaction.mockRejectedValueOnce({
      code: 'P2002',
      message: 'database constraint detail must not escape',
    });

    await expect(
      service.upsert('en', actor, 'RESEND', {
        displayName: 'Resend',
        publicConfig: { from: 'no-reply@notify.example.com' },
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'PLATFORM_INTEGRATION_VERSION_CONFLICT',
        message: 'Integration changed after the client loaded it.',
      },
    });
  });

  it.each([
    { apiKey: 're_too-short' },
    { apiKey: `re_${'a'.repeat(510)}` },
    { webhookSecret: 'whsec_too-short' },
    { webhookSecret: `whsec_${'a'.repeat(510)}` },
  ])(
    'rejects malformed or oversized Resend credentials %#',
    async (credentials) => {
      const { service, prisma, tx } = setup();
      prisma.platformIntegration.findUnique.mockResolvedValue(null);

      await expect(
        service.upsert('en', actor, 'RESEND', {
          displayName: 'Resend',
          publicConfig: { from: 'no-reply@notify.example.com' },
          credentials,
        }),
      ).rejects.toMatchObject({
        response: { code: 'INTEGRATION_CREDENTIAL_INVALID' },
      });
      expect(tx.platformIntegration.create).not.toHaveBeenCalled();
    },
  );

  it('returns the current and still-valid previous webhook secrets only', async () => {
    const { service, prisma, vault } = setup();
    prisma.platformIntegration.findUnique.mockResolvedValue(
      integration(PlatformIntegrationKind.RESEND, {
        status: PlatformIntegrationStatus.DISABLED,
      }),
    );
    vault.decrypt.mockReturnValue({
      apiKey: 're_1234567890abcdefghijklmnop',
      webhookSecret: 'whsec_qrstuvwxyz012345',
      previousWebhookSecret: 'whsec_abcdefghijklmnop',
      previousWebhookSecretExpiresAt: new Date(
        Date.now() + 60_000,
      ).toISOString(),
    });

    await expect(service.resendWebhookSecrets()).resolves.toEqual([
      'whsec_qrstuvwxyz012345',
      'whsec_abcdefghijklmnop',
    ]);

    vault.decrypt.mockReturnValue({
      webhookSecret: 'whsec_qrstuvwxyz012345',
      previousWebhookSecret: 'whsec_abcdefghijklmnop',
      previousWebhookSecretExpiresAt: new Date(
        Date.now() - 60_000,
      ).toISOString(),
    });
    await expect(service.resendWebhookSecrets()).resolves.toEqual([
      'whsec_qrstuvwxyz012345',
    ]);
  });

  it('rejects unknown credential fields', async () => {
    const { service, prisma } = setup();
    prisma.platformIntegration.findUnique.mockResolvedValue(null);

    await expect(
      service.upsert('en', actor, 'RESEND', {
        displayName: 'Resend',
        publicConfig: { from: 'no-reply@notify.example.com' },
        credentials: { baseUrl: 'https://evil.example' },
      }),
    ).rejects.toMatchObject({
      response: { code: 'INTEGRATION_CREDENTIAL_INVALID' },
    });
  });

  it('reports credential state without returning secret values', async () => {
    const { service, prisma, vault } = setup();
    prisma.platformIntegration.findMany.mockResolvedValue([
      integration(PlatformIntegrationKind.RESEND),
    ]);
    vault.decrypt.mockReturnValue({
      apiKey: 're_never-return-this-secret',
      webhookSecret: 'whsec_neverreturn12345',
      previousWebhookSecret: 'whsec_previous12345678',
      previousWebhookSecretExpiresAt: '2026-01-02T00:00:00.000Z',
    });

    const result = await service.list('en');
    const integrations: unknown = result.data?.integrations;
    expect(Array.isArray(integrations)).toBe(true);
    if (!Array.isArray(integrations))
      throw new Error('Expected integrations array.');
    const returned: unknown = integrations[0];

    expect(returned).toMatchObject({
      configuredCredentialFields: ['apiKey', 'webhookSecret'],
      credentialStatus: { apiKey: true, webhookSecret: true },
    });
    const serialized = JSON.stringify(returned);
    expect(serialized).not.toContain('re_never-return-this-secret');
    expect(serialized).not.toContain('whsec_neverreturn12345');
    expect(serialized).not.toContain('whsec_previous12345678');
    expect(serialized).not.toContain('previousWebhookSecret');
  });
});

describe('PlatformIntegrationsService mail provider activation', () => {
  it('disables SMTP before Resend claims MAIL_DELIVERY', async () => {
    const { service, prisma, tx, vault } = setup();
    const resend = integration(PlatformIntegrationKind.RESEND, {
      version: 7,
      lastValidatedAt: new Date('2026-01-02T00:00:00.000Z'),
    });
    const smtp = integration(PlatformIntegrationKind.SMTP, {
      id: 'smtp-1',
      status: PlatformIntegrationStatus.ACTIVE,
      activeSlot: 'MAIL_DELIVERY',
    });
    const activated = {
      ...resend,
      status: PlatformIntegrationStatus.ACTIVE,
      activeSlot: 'MAIL_DELIVERY',
      version: 8,
    };
    prisma.platformIntegration.findUnique.mockResolvedValue(resend);
    vault.decrypt.mockReturnValue({
      apiKey: 're_1234567890abcdefghijklmnop',
      webhookSecret: 'whsec_activation123456',
    });
    tx.platformIntegration.findMany.mockResolvedValue([smtp]);
    tx.platformIntegration.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 1 });
    tx.platformIntegration.findUnique.mockResolvedValue(activated);

    await service.activate('en', actor, 'RESEND', 7);

    expect(tx.platformIntegration.updateMany).toHaveBeenNthCalledWith(1, {
      where: {
        activeSlot: 'MAIL_DELIVERY',
        id: { not: resend.id },
      },
      data: {
        status: PlatformIntegrationStatus.DISABLED,
        activeSlot: null,
        lastErrorCode: null,
        version: { increment: 1 },
        updatedBy: actor.id,
      },
    });
    expect(tx.platformIntegration.updateMany).toHaveBeenNthCalledWith(2, {
      where: { id: resend.id, version: 7 },
      data: {
        status: PlatformIntegrationStatus.ACTIVE,
        activeSlot: 'MAIL_DELIVERY',
        lastErrorCode: null,
        version: { increment: 1 },
        updatedBy: actor.id,
      },
    });
    expect(tx.outboxEvent.create).toHaveBeenNthCalledWith(1, {
      data: {
        eventType: 'platform.integration.disabled.v1',
        aggregateType: 'PlatformIntegration',
        aggregateId: smtp.id,
        payload: {
          kind: PlatformIntegrationKind.SMTP,
          status: PlatformIntegrationStatus.DISABLED,
          reason: 'MAIL_DELIVERY_PROVIDER_REPLACED',
          actorId: actor.id,
        },
      },
    });
  });

  it('clears activeSlot when the provider is disabled', async () => {
    const { service, prisma, tx } = setup();
    const resend = integration(PlatformIntegrationKind.RESEND, {
      version: 4,
      status: PlatformIntegrationStatus.ACTIVE,
      activeSlot: 'MAIL_DELIVERY',
    });
    prisma.platformIntegration.findUnique.mockResolvedValue(resend);
    tx.platformIntegration.updateMany.mockResolvedValue({ count: 1 });
    tx.platformIntegration.findUnique.mockResolvedValue({
      ...resend,
      status: PlatformIntegrationStatus.DISABLED,
      activeSlot: null,
      version: 5,
    });

    await service.disable('en', actor, 'RESEND', 4);

    expect(tx.platformIntegration.findMany).not.toHaveBeenCalled();
    expect(tx.platformIntegration.updateMany).toHaveBeenCalledWith({
      where: { id: resend.id, version: 4 },
      data: {
        status: PlatformIntegrationStatus.DISABLED,
        activeSlot: null,
        lastErrorCode: null,
        version: { increment: 1 },
        updatedBy: actor.id,
      },
    });
  });

  it('requires a webhook secret before Resend can be activated', async () => {
    const { service, prisma, vault } = setup();
    const resend = integration(PlatformIntegrationKind.RESEND, {
      version: 4,
      lastValidatedAt: new Date('2026-01-02T00:00:00.000Z'),
    });
    prisma.platformIntegration.findUnique.mockResolvedValue(resend);
    vault.decrypt.mockReturnValue({
      apiKey: 're_1234567890abcdefghijklmnop',
    });

    await expect(
      service.activate('en', actor, 'RESEND', 4),
    ).rejects.toMatchObject({
      response: { code: 'PLATFORM_INTEGRATION_NOT_CONFIGURED' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    { lastValidatedAt: null, lastErrorCode: null },
    {
      lastValidatedAt: new Date('2026-01-02T00:00:00.000Z'),
      lastErrorCode: 'RESEND_HTTP_401',
    },
  ])(
    'requires a successful delivery test after the latest save %#',
    async (validationState) => {
      const { service, prisma, vault } = setup();
      const resend = integration(PlatformIntegrationKind.RESEND, {
        version: 4,
        ...validationState,
      });
      prisma.platformIntegration.findUnique.mockResolvedValue(resend);
      vault.decrypt.mockReturnValue({
        apiKey: 're_1234567890abcdefghijklmnop',
        webhookSecret: 'whsec_activation123456',
      });

      await expect(
        service.activate('en', actor, 'RESEND', 4),
      ).rejects.toMatchObject({
        response: { code: 'PLATFORM_INTEGRATION_VALIDATION_REQUIRED' },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('rejects malformed Resend credentials during activation', async () => {
    const { service, prisma, vault } = setup();
    const resend = integration(PlatformIntegrationKind.RESEND, {
      version: 4,
      lastValidatedAt: new Date('2026-01-02T00:00:00.000Z'),
    });
    prisma.platformIntegration.findUnique.mockResolvedValue(resend);
    vault.decrypt.mockReturnValue({
      apiKey: 're_1234567890abcdefghijklmnop',
      webhookSecret: 'whsec_short',
    });

    await expect(
      service.activate('en', actor, 'RESEND', 4),
    ).rejects.toMatchObject({
      response: { code: 'PLATFORM_INTEGRATION_NOT_CONFIGURED' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('maps an active-slot P2002 race to a sanitized conflict', async () => {
    const { service, prisma, vault } = setup();
    const resend = integration(PlatformIntegrationKind.RESEND, {
      version: 4,
      lastValidatedAt: new Date('2026-01-02T00:00:00.000Z'),
    });
    prisma.platformIntegration.findUnique.mockResolvedValue(resend);
    prisma.$transaction.mockRejectedValueOnce({
      code: 'P2002',
      message: 'database constraint detail must not escape',
    });
    vault.decrypt.mockReturnValue({
      apiKey: 're_1234567890abcdefghijklmnop',
      webhookSecret: 'whsec_activation123456',
    });

    await expect(
      service.activate('en', actor, 'RESEND', 4),
    ).rejects.toMatchObject({
      response: {
        code: 'PLATFORM_INTEGRATION_ACTIVATION_CONFLICT',
        message:
          'Another mail delivery provider was activated concurrently. Reload and retry.',
      },
    });
  });

  it('throws an optimistic conflict when the version claim loses', async () => {
    const { service, prisma, tx } = setup();
    const resend = integration(PlatformIntegrationKind.RESEND, { version: 4 });
    prisma.platformIntegration.findUnique.mockResolvedValue(resend);
    tx.platformIntegration.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.disable('en', actor, 'RESEND', 4),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.platformIntegration.findUnique).not.toHaveBeenCalled();
  });
});

describe('PlatformIntegrationsService Resend testing', () => {
  afterEach(() => jest.restoreAllMocks());

  it('rejects before persistence or delivery when recipient is omitted', async () => {
    const { service, prisma, tx, vault } = setup();
    const resend = integration(PlatformIntegrationKind.RESEND, { version: 2 });
    prisma.platformIntegration.findUnique.mockResolvedValue(resend);
    vault.decrypt.mockReturnValue({
      apiKey: 're_1234567890abcdefghijklmnop',
    });
    tx.platformIntegration.updateMany.mockResolvedValue({ count: 1 });
    tx.platformIntegration.findUnique.mockResolvedValue(resend);
    const fetchSpy = jest.spyOn(global, 'fetch');

    await expect(
      service.test('en', actor, 'RESEND', {
        version: 2,
        timeoutMs: 1000,
      }),
    ).rejects.toMatchObject({
      response: { code: 'RESEND_TEST_RECIPIENT_REQUIRED' },
    });
    await expect(
      service.test('en', actor, 'RESEND', {
        version: 2,
        recipient: 'not-an-email',
        timeoutMs: 1000,
      }),
    ).rejects.toMatchObject({
      response: { code: 'RESEND_TEST_RECIPIENT_REQUIRED' },
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.platformIntegration.updateMany).not.toHaveBeenCalled();
  });

  it('uses only the fixed Resend API and reports acceptance', async () => {
    const { service, prisma, tx, vault } = setup();
    const resend = integration(PlatformIntegrationKind.RESEND, { version: 2 });
    prisma.platformIntegration.findUnique.mockResolvedValue(resend);
    vault.decrypt.mockReturnValue({
      apiKey: 're_1234567890abcdefghijklmnop',
    });
    tx.platformIntegration.updateMany.mockResolvedValue({ count: 1 });
    tx.platformIntegration.findUnique.mockResolvedValue(resend);
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ id: 'email_provider_123' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const result = await service.test('en', actor, 'RESEND', {
      version: 2,
      recipient: 'operator@example.com',
      timeoutMs: 1000,
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://api.resend.com/emails',
      expect.objectContaining({
        method: 'POST',
      }),
    );
    const request = fetchSpy.mock.calls[0][1];
    const headers = new Headers(request?.headers);
    expect(headers.get('authorization')).toBe(
      'Bearer re_1234567890abcdefghijklmnop',
    );
    expect(headers.get('content-type')).toBe('application/json');
    const idempotencyKey = headers.get('idempotency-key');
    expect(idempotencyKey).toMatch(
      /^smartweb-resend-test-v1-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(idempotencyKey).not.toContain('operator@example.com');
    const body = request?.body;
    expect(typeof body).toBe('string');
    if (typeof body !== 'string') throw new Error('Expected JSON body.');
    const parsedBody: unknown = JSON.parse(body);
    expect(parsedBody).toMatchObject({
      from: 'SmartWeb <no-reply@notify.example.com>',
      to: ['operator@example.com'],
      reply_to: 'support@notify.example.com',
    });
    expect(result.data).toMatchObject({
      validation: {
        ok: true,
        mode: 'DELIVERY',
        deliveryAttempted: true,
        accepted: true,
      },
    });
  });

  it('uses a fresh idempotency key for every real delivery test', async () => {
    const { service, prisma, tx, vault } = setup();
    const resend = integration(PlatformIntegrationKind.RESEND, { version: 2 });
    prisma.platformIntegration.findUnique.mockResolvedValue(resend);
    vault.decrypt.mockReturnValue({
      apiKey: 're_1234567890abcdefghijklmnop',
    });
    tx.platformIntegration.updateMany.mockResolvedValue({ count: 1 });
    tx.platformIntegration.findUnique.mockResolvedValue(resend);
    const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ id: 'email_provider_123' }), {
          status: 200,
        }),
      ),
    );

    await service.test('en', actor, 'RESEND', {
      version: 2,
      recipient: 'operator@example.com',
      timeoutMs: 1000,
    });
    await service.test('en', actor, 'RESEND', {
      version: 2,
      recipient: 'operator@example.com',
      timeoutMs: 1000,
    });

    const keys = fetchSpy.mock.calls.map(([, request]) =>
      new Headers(request?.headers).get('idempotency-key'),
    );
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBeTruthy();
    expect(keys[0]).not.toBe(keys[1]);
  });

  it('does not mark a successful test when Resend omits a bounded provider id', async () => {
    const { service, prisma, tx, vault } = setup();
    const resend = integration(PlatformIntegrationKind.RESEND, { version: 2 });
    prisma.platformIntegration.findUnique.mockResolvedValue(resend);
    vault.decrypt.mockReturnValue({
      apiKey: 're_1234567890abcdefghijklmnop',
    });
    tx.platformIntegration.updateMany.mockResolvedValue({ count: 1 });
    tx.platformIntegration.findUnique.mockResolvedValue(resend);
    jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ id: '' }), {
        status: 200,
      }),
    );

    await expect(
      service.test('en', actor, 'RESEND', {
        version: 2,
        recipient: 'operator@example.com',
        timeoutMs: 1000,
      }),
    ).rejects.toMatchObject({
      response: { code: 'PLATFORM_INTEGRATION_TEST_FAILED' },
    });
    const calls: unknown = tx.platformIntegration.updateMany.mock.calls;
    if (!isUnknownArray(calls) || !isUnknownArray(calls[0]))
      throw new Error('Expected update calls.');
    const failureUpdate: unknown = calls[0][0];
    if (!isRecord(failureUpdate) || !isRecord(failureUpdate.data))
      throw new Error('Expected a failure update payload.');
    expect(failureUpdate.where).toEqual({ id: resend.id, version: 2 });
    expect(failureUpdate.data.lastErrorCode).toBe('RESEND_RESPONSE_INVALID');
  });
});

function setup(environmentOverrides: Record<string, string> = {}) {
  const tx = {
    platformIntegration: {
      create: jest.fn(),
      updateMany: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
    outboxEvent: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma = {
    platformIntegration: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
    $transaction: jest.fn((callback: (client: any) => unknown) =>
      Promise.resolve(callback(tx)),
    ),
  };
  const vault = { decrypt: jest.fn(), encrypt: jest.fn() };
  const values: Record<string, string> = {
    SMTP_ENABLED: 'true',
    SMTP_HOST: 'smtp.env.example.com',
    SMTP_PORT: '587',
    SMTP_SECURE: 'false',
    SMTP_REQUIRE_TLS: 'true',
    SMTP_FROM: 'SmartWeb <sender@example.com>',
    SMTP_USER: 'env-user',
    SMTP_PASSWORD: 'env-password',
    ...environmentOverrides,
  };
  const config = {
    get: jest.fn((key: string, fallback?: string) => values[key] ?? fallback),
    getOrThrow: jest.fn((key: string) => {
      const value = values[key];
      if (!value) throw new Error(`${key} is missing.`);
      return value;
    }),
  };
  const service = new PlatformIntegrationsService(
    prisma as unknown as PrismaService,
    vault as unknown as IntegrationCredentialVaultService,
    config as unknown as ConfigService,
    { get: jest.fn() } as unknown as RequestContextService,
  );
  return { service, prisma, tx, vault, config };
}

function integration(
  kind: PlatformIntegrationKind,
  overrides: Record<string, unknown> = {},
) {
  const resend = kind === PlatformIntegrationKind.RESEND;
  return {
    id: `${kind.toLowerCase()}-1`,
    kind,
    displayName: kind,
    status: PlatformIntegrationStatus.DRAFT,
    activeSlot: null,
    publicConfig: resend
      ? {
          from: 'SmartWeb <no-reply@notify.example.com>',
          replyTo: 'support@notify.example.com',
        }
      : {
          host: 'smtp.resend.com',
          port: 587,
          secure: false,
          requireTls: true,
          from: 'SmartWeb <no-reply@notify.example.com>',
        },
    credentialsCiphertext: 'ciphertext',
    credentialsIv: 'iv',
    credentialsAuthTag: 'tag',
    credentialFingerprint: 'fingerprint',
    credentialMask: '********cret',
    credentialVersion: 1,
    configurationVersion: 1,
    version: 1,
    lastValidatedAt: null,
    lastErrorCode: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function credentialEnvelope() {
  return {
    credentialsCiphertext: 'new-ciphertext',
    credentialsIv: 'new-iv',
    credentialsAuthTag: 'new-tag',
    credentialFingerprint: 'new-fingerprint',
    credentialMask: '********mnop',
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}
