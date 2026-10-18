import { UnrecoverableError } from 'bullmq';
import {
  MailDeliveryOperationException,
  type MailDeliveryService,
} from '@/modules/auth/mail/mail-delivery.service';
import { AuthMailProcessor } from '@/modules/auth/queues/processors/auth-mail.processor';

describe('AuthMailProcessor', () => {
  it('renders a queued notification and derives a stable delivery key from the job id', async () => {
    const send = jest.fn().mockResolvedValue(undefined);
    const processor = createProcessor(send);
    const job = {
      id: 'notification-42',
      data: {
        type: 'PLATFORM_NOTIFICATION',
        to: 'member@example.com',
        title: 'Account notice',
        message: '<strong>Hello</strong>\nTom & "Co"',
        actionUrl: 'https://smartweb.example/action?a=1&b="two"',
      },
    } as never;

    await processor.process(job);
    await processor.process(job);

    const expectedDelivery = {
      idempotencyKey: 'auth-mail:notification-42',
      messageType: 'PLATFORM_NOTIFICATION',
      to: 'member@example.com',
      subject: 'Account notice',
      text: '<strong>Hello</strong>\nTom & "Co"\n\nhttps://smartweb.example/action?a=1&b="two"',
      html: '<div><p>&lt;strong&gt;Hello&lt;/strong&gt;</p><p>Tom &amp; &quot;Co&quot;</p><p><a href="https://smartweb.example/action?a=1&amp;b=&quot;two&quot;">https://smartweb.example/action?a=1&amp;b=&quot;two&quot;</a></p></div>',
    };
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenNthCalledWith(1, expectedDelivery);
    expect(send).toHaveBeenNthCalledWith(2, expectedDelivery);
  });

  it('accepts a safe internal notification action path', async () => {
    const send = jest.fn().mockResolvedValue(undefined);
    const processor = createProcessor(send);

    await processor.process({
      id: 'notification-internal',
      data: {
        type: 'PLATFORM_NOTIFICATION',
        to: 'member@example.com',
        title: 'Plan notice',
        message: 'Review your plan.',
        actionUrl: '/studio/plans?tab=billing',
      },
    } as never);

    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: 'auth-mail:notification-internal',
        text: 'Review your plan.\n\n/studio/plans?tab=billing',
      }),
    );
  });

  it('delivers a localized invitation with its type and one-time job key', async () => {
    const send = jest.fn().mockResolvedValue(undefined);
    const processor = createProcessor(send);

    await processor.process({
      id: 'invitation-7',
      data: {
        type: 'APPLICATION_INVITATION',
        to: 'member@example.com',
        language: 'en',
        applicationName: 'Smart CRM',
        invitationUrl:
          'https://smartweb.example/auth/application-invitation?token=secret',
        expiresAt: '2026-07-26T12:00:00.000Z',
      },
    } as never);

    expect(send).toHaveBeenCalledWith({
      idempotencyKey: 'auth-mail:invitation-7',
      messageType: 'APPLICATION_INVITATION',
      to: 'member@example.com',
      subject: 'Application invitation — Smart CRM',
      text: 'Open the invitation link to join this application Smart CRM: https://smartweb.example/auth/application-invitation?token=secret\nThe link expires at: 2026-07-26T12:00:00.000Z',
    });
  });

  it.each([
    [
      'az',
      'İş sahəsi dəvəti — Acme Workspace',
      'Bu iş sahəsinə qoşulmaq üçün dəvət linkini açın Acme Workspace: https://smartweb.example/auth/workspace-invitation?token=secret\nLinkin son istifadə vaxtı: 2026-10-19T12:00:00.000Z',
    ],
    [
      'en',
      'Workspace invitation — Acme Workspace',
      'Open the invitation link to join this workspace Acme Workspace: https://smartweb.example/auth/workspace-invitation?token=secret\nThe link expires at: 2026-10-19T12:00:00.000Z',
    ],
    [
      'ru',
      'Приглашение в рабочее пространство — Acme Workspace',
      'Откройте ссылку приглашения, чтобы присоединиться к рабочему пространству Acme Workspace: https://smartweb.example/auth/workspace-invitation?token=secret\nСсылка действительна до: 2026-10-19T12:00:00.000Z',
    ],
  ] as const)(
    'delivers the %s workspace invitation template',
    async (language, subject, text) => {
      const send = jest.fn().mockResolvedValue(undefined);
      const processor = createProcessor(send);

      await processor.process({
        id: `workspace-invitation-${language}`,
        data: {
          type: 'WORKSPACE_INVITATION',
          to: 'member@example.com',
          language,
          workspaceName: 'Acme Workspace',
          invitationUrl:
            'https://smartweb.example/auth/workspace-invitation?token=secret',
          expiresAt: '2026-10-19T12:00:00.000Z',
        },
      } as never);

      expect(send).toHaveBeenCalledWith({
        idempotencyKey: `auth-mail:workspace-invitation-${language}`,
        messageType: 'WORKSPACE_INVITATION',
        to: 'member@example.com',
        subject,
        text,
      });
    },
  );

  it.each([
    [
      'reset-password',
      {
        type: 'RESET_PASSWORD',
        to: 'member@example.com',
        language: 'en',
        resetUrl: 'https://smartweb.example/auth/reset-password?token=secret',
        expiresAt: '2026-07-26T12:00:00.000Z',
      },
      {
        messageType: 'RESET_PASSWORD',
        subject: 'Reset your password',
        text: 'Open this link to reset your password: https://smartweb.example/auth/reset-password?token=secret',
      },
    ],
    [
      'password-changed',
      {
        type: 'PASSWORD_CHANGED',
        to: 'member@example.com',
        language: 'en',
        changedAt: '2026-07-26T12:00:00.000Z',
        ipAddress: '2001:db8::1',
      },
      {
        messageType: 'PASSWORD_CHANGED',
        subject: 'Your password was changed',
        text: 'Your account password was changed. Change time: 2026-07-26T12:00:00.000Z',
      },
    ],
  ])('renders the valid %s template', async (jobName, data, expected) => {
    const send = jest.fn().mockResolvedValue(undefined);
    const processor = createProcessor(send);

    await processor.process({ id: jobName, data } as never);

    expect(send).toHaveBeenCalledWith({
      idempotencyKey: `auth-mail:${jobName}`,
      to: 'member@example.com',
      ...expected,
    });
  });

  it('fails permanently before delivery when BullMQ did not assign a job id', async () => {
    const send = jest.fn();
    const processor = createProcessor(send);

    const result = processor.process({
      data: {
        type: 'VERIFY_EMAIL',
        to: 'member@example.com',
        language: 'en',
        verificationUrl: 'https://smartweb.example/verify?token=secret',
        expiresAt: '2026-07-26T12:00:00.000Z',
      },
    } as never);

    await expect(result).rejects.toBeInstanceOf(UnrecoverableError);
    await expect(result).rejects.toThrow('Email job id is required.');
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    [
      'unknown job type',
      {
        type: 'LEGACY_PASSWORD_CHANGED',
        to: 'member@example.com',
        language: 'en',
        changedAt: '2026-07-26T12:00:00.000Z',
      },
    ],
    ['non-object payload', null],
    [
      'missing required field',
      {
        type: 'VERIFY_EMAIL',
        to: 'member@example.com',
        language: 'en',
        expiresAt: '2026-07-26T12:00:00.000Z',
      },
    ],
    [
      'wrong required field type',
      {
        type: 'VERIFY_EMAIL',
        to: 'member@example.com',
        language: 'en',
        verificationUrl: 42,
        expiresAt: '2026-07-26T12:00:00.000Z',
      },
    ],
    [
      'unsupported language',
      {
        type: 'VERIFY_EMAIL',
        to: 'member@example.com',
        language: 'de',
        verificationUrl: 'https://smartweb.example/verify?token=secret',
        expiresAt: '2026-07-26T12:00:00.000Z',
      },
    ],
    [
      'invalid calendar date',
      {
        type: 'VERIFY_EMAIL',
        to: 'member@example.com',
        language: 'en',
        verificationUrl: 'https://smartweb.example/verify?token=secret',
        expiresAt: '2026-02-30T12:00:00.000Z',
      },
    ],
    [
      'stale extra field',
      {
        type: 'VERIFY_EMAIL',
        to: 'member@example.com',
        language: 'en',
        verificationUrl: 'https://smartweb.example/verify?token=secret',
        expiresAt: '2026-07-26T12:00:00.000Z',
        legacyToken: 'secret',
      },
    ],
  ])(
    'rejects %s without falling through to another template',
    async (_name, data) => {
      const send = jest.fn();
      const processor = createProcessor(send);

      const error = await processor
        .process({ id: 'malformed-1', data } as never)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(UnrecoverableError);
      expect(error).toMatchObject({ message: 'Invalid email job payload.' });
      expect(send).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      'recipient CRLF injection',
      {
        type: 'VERIFY_EMAIL',
        to: 'member@example.com\r\nBcc: attacker@example.com',
        language: 'en',
        verificationUrl:
          'https://smartweb.example/verify?token=never-reflect-this-token',
        expiresAt: '2026-07-26T12:00:00.000Z',
      },
    ],
    [
      'notification title CRLF injection',
      {
        type: 'PLATFORM_NOTIFICATION',
        to: 'member@example.com',
        title: 'Notice\r\nBcc: attacker@example.com',
        message: 'Message',
      },
    ],
    [
      'application subject control character',
      {
        type: 'APPLICATION_INVITATION',
        to: 'member@example.com',
        language: 'en',
        applicationName: 'Smart\u0000CRM',
        invitationUrl:
          'https://smartweb.example/invitation?token=never-reflect-this-token',
        expiresAt: '2026-07-26T12:00:00.000Z',
      },
    ],
    [
      'non-http token URL',
      {
        type: 'RESET_PASSWORD',
        to: 'member@example.com',
        language: 'en',
        resetUrl: 'javascript:alert(1)?token=never-reflect-this-token',
        expiresAt: '2026-07-26T12:00:00.000Z',
      },
    ],
    [
      'relative token URL',
      {
        type: 'RESET_PASSWORD',
        to: 'member@example.com',
        language: 'en',
        resetUrl: '/auth/reset-password?token=never-reflect-this-token',
        expiresAt: '2026-07-26T12:00:00.000Z',
      },
    ],
    [
      'protocol-relative notification URL',
      {
        type: 'PLATFORM_NOTIFICATION',
        to: 'member@example.com',
        title: 'Notice',
        message: 'Message',
        actionUrl: '//attacker.example/path?token=never-reflect-this-token',
      },
    ],
    [
      'backslash notification URL',
      {
        type: 'PLATFORM_NOTIFICATION',
        to: 'member@example.com',
        title: 'Notice',
        message: 'Message',
        actionUrl: '/\\attacker.example/path',
      },
    ],
  ])('rejects %s with a non-reflective error', async (_name, data) => {
    const send = jest.fn();
    const processor = createProcessor(send);

    const error = await processor
      .process({ id: 'security-1', data } as never)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(UnrecoverableError);
    expect(error).toMatchObject({ message: 'Invalid email job payload.' });
    expect(String((error as Error).message)).not.toContain(
      'member@example.com',
    );
    expect(String((error as Error).message)).not.toContain(
      'never-reflect-this-token',
    );
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    [
      'overlong recipient',
      {
        type: 'VERIFY_EMAIL',
        to: `${'a'.repeat(245)}@example.com`,
        language: 'en',
        verificationUrl: 'https://smartweb.example/verify?token=secret',
        expiresAt: '2026-07-26T12:00:00.000Z',
      },
    ],
    [
      'overlong title',
      {
        type: 'PLATFORM_NOTIFICATION',
        to: 'member@example.com',
        title: 'a'.repeat(201),
        message: 'Message',
      },
    ],
    [
      'overlong body',
      {
        type: 'PLATFORM_NOTIFICATION',
        to: 'member@example.com',
        title: 'Notice',
        message: 'a'.repeat(20_001),
      },
    ],
    [
      'overlong URL',
      {
        type: 'VERIFY_EMAIL',
        to: 'member@example.com',
        language: 'en',
        verificationUrl: `https://smartweb.example/${'a'.repeat(4_100)}`,
        expiresAt: '2026-07-26T12:00:00.000Z',
      },
    ],
    [
      'overlong IP address',
      {
        type: 'PASSWORD_CHANGED',
        to: 'member@example.com',
        language: 'en',
        changedAt: '2026-07-26T12:00:00.000Z',
        ipAddress: 'a'.repeat(129),
      },
    ],
  ])('rejects %s at the worker boundary', async (_name, data) => {
    const send = jest.fn();
    const processor = createProcessor(send);

    await expect(
      processor.process({ id: 'bounded-1', data } as never),
    ).rejects.toMatchObject({ message: 'Invalid email job payload.' });
    expect(send).not.toHaveBeenCalled();
  });

  it.each(['job\r\nmalformed', '', 'a'.repeat(201)])(
    'rejects an unsafe BullMQ job id without reflecting it',
    async (id) => {
      const send = jest.fn();
      const processor = createProcessor(send);

      const error = await processor
        .process({
          id,
          data: {
            type: 'VERIFY_EMAIL',
            to: 'member@example.com',
            language: 'en',
            verificationUrl: 'https://smartweb.example/verify?token=secret',
            expiresAt: '2026-07-26T12:00:00.000Z',
          },
        } as never)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(UnrecoverableError);
      expect(error).toMatchObject({ message: 'Email job id is required.' });
      if (id.length > 0) expect((error as Error).message).not.toContain(id);
      expect(send).not.toHaveBeenCalled();
    },
  );

  it('turns a permanent provider failure into a BullMQ unrecoverable error', async () => {
    const send = jest.fn().mockRejectedValue(
      new MailDeliveryOperationException({
        code: 'validation_error',
        retryable: false,
      }),
    );
    const processor = createProcessor(send);

    const result = processor.process({
      id: 'verify-9',
      data: {
        type: 'VERIFY_EMAIL',
        to: 'member@example.com',
        language: 'en',
        verificationUrl: 'https://smartweb.example/verify?token=secret',
        expiresAt: '2026-07-26T12:00:00.000Z',
      },
    } as never);

    await expect(result).rejects.toBeInstanceOf(UnrecoverableError);
    await expect(result).rejects.toThrow('Permanent email delivery failure.');
    await expect(result).rejects.not.toThrow('validation_error');
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: 'auth-mail:verify-9',
        messageType: 'VERIFY_EMAIL',
      }),
    );
  });

  it('preserves a retryable delivery error so BullMQ can retry it', async () => {
    const error = new MailDeliveryOperationException({
      code: 'rate_limit_exceeded',
      retryable: true,
    });
    const send = jest.fn().mockRejectedValue(error);
    const processor = createProcessor(send);

    await expect(
      processor.process({
        id: 'verify-10',
        data: {
          type: 'VERIFY_EMAIL',
          to: 'member@example.com',
          language: 'en',
          verificationUrl: 'https://smartweb.example/verify?token=secret',
          expiresAt: '2026-07-26T12:00:00.000Z',
        },
      } as never),
    ).rejects.toBe(error);
  });
});

function createProcessor(send: jest.Mock): AuthMailProcessor {
  return new AuthMailProcessor({
    send,
  } as unknown as MailDeliveryService);
}
