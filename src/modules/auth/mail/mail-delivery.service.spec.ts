import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailDeliveryProvider, EmailDeliveryStatus } from '@prisma/client';
import { createTransport } from 'nodemailer';
import {
  MailDeliveryOperationException,
  MailDeliveryService,
  MailDeliveryUnavailableException,
} from '@/modules/auth/mail/mail-delivery.service';
import { ResendClientError } from '@/modules/integrations/clients/resend.client';
import { EmailDeliveryStoreError } from '@/modules/integrations/services/email-delivery-store.service';

jest.mock('nodemailer', () => ({ createTransport: jest.fn() }));

const DELIVERY_ID = 'delivery-1';
const LEASE_TOKEN = '10000000-0000-4000-8000-000000000001';

describe('MailDeliveryService', () => {
  const createTransportMock = createTransport as jest.MockedFunction<
    typeof createTransport
  >;
  let verify: jest.Mock;
  let sendMail: jest.Mock;
  let loggerError: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    verify = jest.fn();
    sendMail = jest.fn().mockResolvedValue({ messageId: 'smtp-message-1' });
    createTransportMock.mockReturnValue({ verify, sendMail } as never);
    loggerError = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('keeps the application alive when SMTP startup verification fails', async () => {
    verify.mockRejectedValue(
      Object.assign(new Error('SMTP quota reached'), {
        code: 'EAUTH',
        responseCode: 535,
        command: 'AUTH PLAIN',
      }),
    );
    const { service } = setup();

    await expect(service.onApplicationBootstrap()).resolves.toBeUndefined();
    expect(loggerError).toHaveBeenCalledWith(
      expect.stringContaining('SMTP_STARTUP_VERIFY_FAILED'),
    );
  });

  it('fails closed when no mail delivery provider is configured', async () => {
    const { service, deliveryStore } = setup({ runtimeConfig: null });

    await expect(service.send(message())).rejects.toMatchObject({
      name: MailDeliveryUnavailableException.name,
      reason: 'SMTP_NOT_CONFIGURED',
    });
    expect(deliveryStore.beginAttempt).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('inspects the provider-independent semantic message before resolving current configuration', async () => {
    const { service, deliveryStore, integrations } = setup({
      runtimeConfig: null,
      inspectResult: inspected({
        provider: EmailDeliveryProvider.RESEND,
        status: EmailDeliveryStatus.ACCEPTED,
      }),
    });

    await expect(service.send(message())).resolves.toBeUndefined();

    expect(deliveryStore.inspect).toHaveBeenCalledWith({
      idempotencyKey: 'auth-mail:job-1',
      messageType: 'VERIFY_EMAIL',
      payload: {
        to: 'recipient@example.com',
        subject: 'Subject',
        text: 'Message',
        html: '<p>Message</p>',
      },
    });
    expect(integrations.mailDelivery).not.toHaveBeenCalled();
    expect(deliveryStore.beginAttempt).not.toHaveBeenCalled();
    expect(deliveryStore.markDispatchStarted).not.toHaveBeenCalled();
  });

  it.each([
    [EmailDeliveryStatus.FAILED, 'email_delivery_previously_failed'],
    [EmailDeliveryStatus.UNCERTAIN, 'email_delivery_outcome_uncertain'],
  ] as const)(
    'fails a provider-independent stored %s delivery before config lookup',
    async (status, expectedCode) => {
      const { service, deliveryStore, integrations } = setup({
        runtimeConfig: null,
        inspectResult: inspected({ status }),
      });

      await expect(service.send(message())).rejects.toMatchObject({
        code: expectedCode,
        retryable: false,
      });
      expect(integrations.mailDelivery).not.toHaveBeenCalled();
      expect(deliveryStore.beginAttempt).not.toHaveBeenCalled();
    },
  );

  it('permanently fails a definitive Resend idempotency mismatch', async () => {
    const { service, resendClient, deliveryStore } = setup({
      runtimeConfig: resendConfig(),
      failureOutcomes: {
        permanent: outcome({
          provider: EmailDeliveryProvider.RESEND,
          status: EmailDeliveryStatus.FAILED,
        }),
      },
    });
    resendClient.send.mockRejectedValue(
      new ResendClientError({
        status: 409,
        code: 'invalid_idempotent_request',
        retryable: false,
      }),
    );

    await expect(service.send(message())).rejects.toMatchObject({
      code: 'invalid_idempotent_request',
      retryable: false,
    });
    expect(deliveryStore.markPermanentFailure).toHaveBeenCalledWith(
      DELIVERY_ID,
      LEASE_TOKEN,
      'invalid_idempotent_request',
    );
    expect(deliveryStore.markAmbiguousFailure).not.toHaveBeenCalled();
  });

  it.each([
    EmailDeliveryStatus.PENDING,
    EmailDeliveryStatus.BLOCKED,
    EmailDeliveryStatus.DISPATCHING,
  ])(
    'continues a stored %s delivery through current config and beginAttempt',
    async (status) => {
      const { service, deliveryStore, integrations } = setup({
        inspectResult: inspected({ status }),
        beginResult: beginResult({
          status: EmailDeliveryStatus.ACCEPTED,
          shouldSend: false,
          leaseToken: undefined,
        }),
      });

      await expect(service.send(message())).resolves.toBeUndefined();
      expect(integrations.mailDelivery).toHaveBeenCalledTimes(1);
      expect(deliveryStore.beginAttempt).toHaveBeenCalledTimes(1);
      expect(deliveryStore.markDispatchStarted).not.toHaveBeenCalled();
    },
  );

  it('begins the provider-neutral ledger and accepts SMTP with the claim lease', async () => {
    const { service, deliveryStore } = setup({
      runtimeConfig: smtpConfig({ configurationVersion: 17 }),
    });

    await expect(service.send(message())).resolves.toBeUndefined();

    expect(deliveryStore.beginAttempt).toHaveBeenCalledWith({
      provider: EmailDeliveryProvider.SMTP,
      configurationVersion: 17,
      idempotencyKey: 'auth-mail:job-1',
      messageType: 'VERIFY_EMAIL',
      payload: {
        from: 'SmartWeb <sender@example.com>',
        to: 'recipient@example.com',
        subject: 'Subject',
        text: 'Message',
        html: '<p>Message</p>',
      },
    });
    expect(sendMail).toHaveBeenCalledWith({
      from: 'SmartWeb <sender@example.com>',
      to: 'recipient@example.com',
      subject: 'Subject',
      text: 'Message',
      html: '<p>Message</p>',
    });
    expect(deliveryStore.markDispatchStarted).toHaveBeenCalledWith(
      DELIVERY_ID,
      LEASE_TOKEN,
    );
    expect(
      deliveryStore.markDispatchStarted.mock.invocationCallOrder[0],
    ).toBeLessThan(sendMail.mock.invocationCallOrder[0]);
    expect(deliveryStore.markAccepted).toHaveBeenCalledWith(
      DELIVERY_ID,
      LEASE_TOKEN,
    );
  });

  it('begins the same provider-neutral ledger for Resend and accepts with its provider id', async () => {
    const { service, resendClient, deliveryStore } = setup({
      runtimeConfig: resendConfig({ configurationVersion: 23 }),
    });
    resendClient.send.mockResolvedValue('resend-message-1');

    await expect(service.send(message())).resolves.toBeUndefined();

    const payload = {
      from: 'SmartWeb <sender@smartweb.az>',
      to: 'recipient@example.com',
      subject: 'Subject',
      text: 'Message',
      html: '<p>Message</p>',
      reply_to: 'support@smartweb.az',
    };
    expect(deliveryStore.beginAttempt).toHaveBeenCalledWith({
      provider: EmailDeliveryProvider.RESEND,
      configurationVersion: 23,
      idempotencyKey: 'auth-mail:job-1',
      messageType: 'VERIFY_EMAIL',
      payload,
    });
    expect(resendClient.send).toHaveBeenCalledWith(
      're_test_api_key',
      expect.stringMatching(/^smartweb-email-v1-[a-f0-9]{64}$/),
      payload,
    );
    expect(deliveryStore.markDispatchStarted).toHaveBeenCalledWith(
      DELIVERY_ID,
      LEASE_TOKEN,
    );
    expect(
      deliveryStore.markDispatchStarted.mock.invocationCallOrder[0],
    ).toBeLessThan(resendClient.send.mock.invocationCallOrder[0]);
    expect(deliveryStore.markAccepted).toHaveBeenCalledWith(
      DELIVERY_ID,
      LEASE_TOKEN,
      'resend-message-1',
    );
    expect(createTransportMock).not.toHaveBeenCalled();
  });

  it.each([
    EmailDeliveryStatus.ACCEPTED,
    EmailDeliveryStatus.SENT,
    EmailDeliveryStatus.DELAYED,
    EmailDeliveryStatus.DELIVERED,
    EmailDeliveryStatus.BOUNCED,
    EmailDeliveryStatus.COMPLAINED,
    EmailDeliveryStatus.SUPPRESSED,
  ])('does not resend a stored %s delivery', async (status) => {
    const { service, resendClient, deliveryStore } = setup({
      runtimeConfig: resendConfig(),
      beginResult: beginResult({
        provider: EmailDeliveryProvider.RESEND,
        status,
        shouldSend: false,
        leaseToken: undefined,
      }),
    });

    await expect(service.send(message())).resolves.toBeUndefined();

    expect(resendClient.send).not.toHaveBeenCalled();
    expect(deliveryStore.markAccepted).not.toHaveBeenCalled();
    expect(createTransportMock).not.toHaveBeenCalled();
  });

  it('returns a retryable safe failure when another PENDING lease owns the send', async () => {
    const { service, resendClient } = setup({
      runtimeConfig: resendConfig(),
      beginResult: beginResult({
        provider: EmailDeliveryProvider.RESEND,
        status: EmailDeliveryStatus.PENDING,
        shouldSend: false,
        leaseToken: undefined,
      }),
    });

    await expect(service.send(message())).rejects.toMatchObject({
      name: MailDeliveryOperationException.name,
      code: 'email_delivery_attempt_in_progress',
      retryable: true,
      message: 'Email delivery failed.',
    });
    expect(resendClient.send).not.toHaveBeenCalled();
  });

  it('keeps a stored BLOCKED delivery retryable for a newer configuration', async () => {
    const { service, resendClient } = setup({
      runtimeConfig: resendConfig(),
      beginResult: beginResult({
        provider: EmailDeliveryProvider.RESEND,
        status: EmailDeliveryStatus.BLOCKED,
        shouldSend: false,
        leaseToken: undefined,
      }),
    });

    await expect(service.send(message())).rejects.toMatchObject({
      name: MailDeliveryOperationException.name,
      code: 'email_delivery_configuration_blocked',
      retryable: true,
    });
    expect(resendClient.send).not.toHaveBeenCalled();
  });

  it.each([
    [EmailDeliveryStatus.FAILED, 'email_delivery_previously_failed'],
    [EmailDeliveryStatus.UNCERTAIN, 'email_delivery_outcome_uncertain'],
  ] as const)(
    'does not retry a stored %s delivery',
    async (status, expectedCode) => {
      const { service, resendClient } = setup({
        runtimeConfig: resendConfig(),
        beginResult: beginResult({
          provider: EmailDeliveryProvider.RESEND,
          status,
          shouldSend: false,
          leaseToken: undefined,
        }),
      });

      await expect(service.send(message())).rejects.toMatchObject({
        name: MailDeliveryOperationException.name,
        code: expectedCode,
        retryable: false,
      });
      expect(resendClient.send).not.toHaveBeenCalled();
    },
  );

  it('does not perform provider I/O unless dispatch authorization is applied', async () => {
    const { service, deliveryStore, resendClient } = setup({
      runtimeConfig: resendConfig(),
      dispatchOutcome: outcome({
        provider: EmailDeliveryProvider.RESEND,
        status: EmailDeliveryStatus.DISPATCHING,
        applied: false,
      }),
    });

    await expect(service.send(message())).rejects.toMatchObject({
      code: 'email_delivery_attempt_in_progress',
      retryable: true,
    });
    expect(deliveryStore.markDispatchStarted).toHaveBeenCalledWith(
      DELIVERY_ID,
      LEASE_TOKEN,
    );
    expect(resendClient.send).not.toHaveBeenCalled();
    expect(deliveryStore.markAccepted).not.toHaveBeenCalled();
  });

  it('does not perform provider I/O when recording the dispatch boundary fails', async () => {
    const { service, deliveryStore, resendClient } = setup({
      runtimeConfig: resendConfig(),
    });
    deliveryStore.markDispatchStarted.mockRejectedValue(
      new EmailDeliveryStoreError('email_delivery_database_unavailable', true),
    );

    await expect(service.send(message())).rejects.toMatchObject({
      code: 'email_delivery_database_unavailable',
      retryable: true,
    });
    expect(resendClient.send).not.toHaveBeenCalled();
    expect(deliveryStore.markAccepted).not.toHaveBeenCalled();
  });

  it('releases a PENDING lease when SMTP transport construction fails before dispatch', async () => {
    createTransportMock.mockImplementationOnce(() => {
      throw new Error('local transport setup failed');
    });
    const { service, deliveryStore } = setup();

    await expect(service.send(message())).rejects.toMatchObject({
      code: 'smtp_transport_initialization_failed',
      retryable: true,
      message: 'Email delivery failed.',
    });
    expect(deliveryStore.markRetryableFailure).toHaveBeenCalledWith(
      DELIVERY_ID,
      LEASE_TOKEN,
      'smtp_transport_initialization_failed',
    );
    expect(deliveryStore.markDispatchStarted).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('blocks a local SMTP authentication setup failure before dispatch', async () => {
    createTransportMock.mockImplementationOnce(() => {
      throw Object.assign(new Error('invalid auth setup'), { code: 'EAUTH' });
    });
    const { service, deliveryStore } = setup({
      failureOutcomes: {
        configuration: outcome({ status: EmailDeliveryStatus.BLOCKED }),
      },
    });

    await expect(service.send(message())).rejects.toMatchObject({
      code: 'smtp_configuration_failed',
      retryable: true,
    });
    expect(deliveryStore.markConfigurationFailure).toHaveBeenCalledWith(
      DELIVERY_ID,
      LEASE_TOKEN,
      'smtp_configuration_failed',
    );
    expect(deliveryStore.markDispatchStarted).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('records SMTP authentication errors as configuration BLOCKED and exposes only a safe error', async () => {
    const recipient = 'private.patient@example.com';
    sendMail.mockRejectedValue(
      Object.assign(
        new Error(`Mailbox ${recipient} rejected password secret`),
        {
          code: 'EAUTH',
          responseCode: 535,
          command: `AUTH ${recipient}`,
        },
      ),
    );
    const { service, deliveryStore } = setup({
      failureOutcomes: {
        configuration: outcome({ status: EmailDeliveryStatus.BLOCKED }),
      },
    });

    await expect(
      service.send(message({ to: recipient, subject: 'Private appointment' })),
    ).rejects.toMatchObject({
      name: MailDeliveryOperationException.name,
      code: 'smtp_configuration_failed',
      retryable: true,
      message: 'Email delivery failed.',
    });
    expect(deliveryStore.markConfigurationFailure).toHaveBeenCalledWith(
      DELIVERY_ID,
      LEASE_TOKEN,
      'smtp_configuration_failed',
    );
    expect(deliveryStore.markRetryableFailure).not.toHaveBeenCalled();
    expect(deliveryStore.markPermanentFailure).not.toHaveBeenCalled();

    const logOutput = loggerError.mock.calls.flat().join(' ');
    expect(logOutput).toContain('SMTP_SEND_FAILED');
    expect(logOutput).toContain('smtp_configuration_failed');
    expect(logOutput).not.toContain(recipient);
    expect(logOutput).not.toContain('Mailbox');
    expect(logOutput).not.toContain('password secret');
    expect(logOutput).not.toContain('Private appointment');
  });

  it('releases the SMTP lease for a retryable 451 response', async () => {
    sendMail.mockRejectedValue(
      Object.assign(new Error('temporary provider response'), {
        code: 'EENVELOPE',
        responseCode: 451,
      }),
    );
    const { service, deliveryStore } = setup();

    await expect(service.send(message())).rejects.toMatchObject({
      code: 'smtp_temporary_failure',
      retryable: true,
    });
    expect(deliveryStore.markRetryableFailure).toHaveBeenCalledWith(
      DELIVERY_ID,
      LEASE_TOKEN,
      'smtp_temporary_failure',
    );
    expect(deliveryStore.markPermanentFailure).not.toHaveBeenCalled();
    expect(deliveryStore.markAmbiguousFailure).not.toHaveBeenCalled();
  });

  it('treats an SMTP 454 authentication response as a definitive temporary rejection', async () => {
    sendMail.mockRejectedValue(
      Object.assign(new Error('temporary auth failure'), {
        code: 'EAUTH',
        responseCode: 454,
        command: 'AUTH PLAIN',
      }),
    );
    const { service, deliveryStore } = setup();

    await expect(service.send(message())).rejects.toMatchObject({
      code: 'smtp_temporary_failure',
      retryable: true,
    });
    expect(deliveryStore.markRetryableFailure).toHaveBeenCalledWith(
      DELIVERY_ID,
      LEASE_TOKEN,
      'smtp_temporary_failure',
    );
    expect(deliveryStore.markConfigurationFailure).not.toHaveBeenCalled();
    expect(deliveryStore.markAmbiguousFailure).not.toHaveBeenCalled();
  });

  it('safely retries an SMTP connection reset known to occur before DATA', async () => {
    sendMail.mockRejectedValue(
      Object.assign(new Error('connection reset'), {
        code: 'ECONNRESET',
        command: 'EHLO',
      }),
    );
    const { service, deliveryStore } = setup();

    await expect(service.send(message())).rejects.toMatchObject({
      code: 'smtp_temporary_failure',
      retryable: true,
    });
    expect(deliveryStore.markRetryableFailure).toHaveBeenCalledWith(
      DELIVERY_ID,
      LEASE_TOKEN,
      'smtp_temporary_failure',
    );
    expect(deliveryStore.markAmbiguousFailure).not.toHaveBeenCalled();
  });

  it.each([
    ['ETIMEDOUT', 'DATA'],
    ['ECONNECTION', undefined],
    ['ECONNRESET', undefined],
    ['ESOCKET', 'DATA'],
  ] as const)(
    'records SMTP %s at %s as UNCERTAIN and never auto-retries',
    async (code, command) => {
      sendMail.mockRejectedValue(
        Object.assign(new Error('private provider failure'), {
          code,
          ...(command ? { command } : {}),
        }),
      );
      const { service, deliveryStore } = setup();

      await expect(service.send(message())).rejects.toMatchObject({
        code: 'smtp_delivery_uncertain',
        retryable: false,
        message: 'Email delivery failed.',
      });
      expect(deliveryStore.markAmbiguousFailure).toHaveBeenCalledWith(
        DELIVERY_ID,
        LEASE_TOKEN,
        'smtp_delivery_uncertain',
      );
      expect(deliveryStore.markRetryableFailure).not.toHaveBeenCalled();
      expect(deliveryStore.markPermanentFailure).not.toHaveBeenCalled();
    },
  );

  it('permanently fails an SMTP 550 rejection using the active lease', async () => {
    sendMail.mockRejectedValue(
      Object.assign(new Error('recipient rejected'), {
        code: 'EENVELOPE',
        responseCode: 550,
      }),
    );
    const { service, deliveryStore } = setup({
      failureOutcomes: {
        permanent: outcome({ status: EmailDeliveryStatus.FAILED }),
      },
    });

    await expect(service.send(message())).rejects.toMatchObject({
      code: 'smtp_permanent_rejection',
      retryable: false,
    });
    expect(deliveryStore.markPermanentFailure).toHaveBeenCalledWith(
      DELIVERY_ID,
      LEASE_TOKEN,
      'smtp_permanent_rejection',
    );
    expect(deliveryStore.markRetryableFailure).not.toHaveBeenCalled();
  });

  it('uses a stable versioned Resend idempotency key and changes it with configuration', async () => {
    const first = setup({
      runtimeConfig: resendConfig({ configurationVersion: 31 }),
    });
    const repeated = setup({
      runtimeConfig: resendConfig({ configurationVersion: 31 }),
    });
    const changed = setup({
      runtimeConfig: resendConfig({ configurationVersion: 32 }),
    });

    await first.service.send(message());
    await repeated.service.send(message());
    await changed.service.send(message());

    const firstKey = sentResendIdempotencyKey(first.resendClient.send);
    const repeatedKey = sentResendIdempotencyKey(repeated.resendClient.send);
    const changedKey = sentResendIdempotencyKey(changed.resendClient.send);
    expect(firstKey).toMatch(/^smartweb-email-v1-[a-f0-9]{64}$/);
    expect(firstKey).not.toContain('auth-mail:job-1');
    expect(repeatedKey).toBe(firstKey);
    expect(changedKey).not.toBe(firstKey);
  });

  it('blocks Resend configuration errors with the claim lease', async () => {
    const { service, resendClient, deliveryStore } = setup({
      runtimeConfig: resendConfig(),
      failureOutcomes: {
        configuration: outcome({
          provider: EmailDeliveryProvider.RESEND,
          status: EmailDeliveryStatus.BLOCKED,
        }),
      },
    });
    resendClient.send.mockRejectedValue(
      new ResendClientError({
        status: 403,
        code: 'invalid_access',
        retryable: false,
      }),
    );

    await expect(service.send(message())).rejects.toMatchObject({
      code: 'invalid_access',
      retryable: true,
      message: 'Email delivery failed.',
    });
    expect(deliveryStore.markConfigurationFailure).toHaveBeenCalledWith(
      DELIVERY_ID,
      LEASE_TOKEN,
      'invalid_access',
    );
    expect(deliveryStore.markPermanentFailure).not.toHaveBeenCalled();
  });

  it('keeps a Resend 429 retryable and releases the claim lease', async () => {
    const { service, resendClient, deliveryStore } = setup({
      runtimeConfig: resendConfig(),
    });
    resendClient.send.mockRejectedValue(
      new ResendClientError({
        status: 429,
        code: 'rate_limit_exceeded',
        retryable: true,
      }),
    );

    await expect(service.send(message())).rejects.toMatchObject({
      code: 'rate_limit_exceeded',
      retryable: true,
    });
    expect(deliveryStore.markRetryableFailure).toHaveBeenCalledWith(
      DELIVERY_ID,
      LEASE_TOKEN,
      'rate_limit_exceeded',
    );
    expect(deliveryStore.markPermanentFailure).not.toHaveBeenCalled();
    expect(deliveryStore.markAmbiguousFailure).not.toHaveBeenCalled();
  });

  it.each([
    [undefined, 'resend_network_error'],
    [408, 'resend_http_408'],
    [409, 'concurrent_idempotent_requests'],
    [500, 'internal_server_error'],
    [200, 'resend_invalid_response'],
  ] as const)(
    'records ambiguous Resend outcome %s/%s for idempotent recovery',
    async (status, code) => {
      const { service, resendClient, deliveryStore } = setup({
        runtimeConfig: resendConfig(),
      });
      resendClient.send.mockRejectedValue(
        new ResendClientError({
          ...(status === undefined ? {} : { status }),
          code,
          retryable: true,
        }),
      );

      await expect(service.send(message())).rejects.toMatchObject({
        code,
        retryable: true,
      });
      expect(deliveryStore.markAmbiguousFailure).toHaveBeenCalledWith(
        DELIVERY_ID,
        LEASE_TOKEN,
        code,
      );
      expect(deliveryStore.markRetryableFailure).not.toHaveBeenCalled();
      expect(deliveryStore.markPermanentFailure).not.toHaveBeenCalled();
    },
  );

  it('permanently records an immutable Resend request rejection', async () => {
    const { service, resendClient, deliveryStore } = setup({
      runtimeConfig: resendConfig(),
      failureOutcomes: {
        permanent: outcome({
          provider: EmailDeliveryProvider.RESEND,
          status: EmailDeliveryStatus.FAILED,
        }),
      },
    });
    resendClient.send.mockRejectedValue(
      new ResendClientError({
        status: 422,
        code: 'invalid_parameter',
        retryable: false,
      }),
    );

    await expect(service.send(message())).rejects.toMatchObject({
      code: 'invalid_parameter',
      retryable: false,
    });
    expect(deliveryStore.markPermanentFailure).toHaveBeenCalledWith(
      DELIVERY_ID,
      LEASE_TOKEN,
      'invalid_parameter',
    );
    expect(deliveryStore.markConfigurationFailure).not.toHaveBeenCalled();
  });

  it('does not report a provider failure when a lease race reveals an accepted delivery', async () => {
    sendMail.mockRejectedValue(
      Object.assign(new Error('connection reset'), {
        code: 'ECONNRESET',
        command: 'EHLO',
      }),
    );
    const { service, deliveryStore } = setup({
      failureOutcomes: {
        retryable: outcome({
          status: EmailDeliveryStatus.ACCEPTED,
          applied: false,
        }),
      },
    });

    await expect(service.send(message())).resolves.toBeUndefined();
    expect(deliveryStore.markRetryableFailure).toHaveBeenCalledWith(
      DELIVERY_ID,
      LEASE_TOKEN,
      'smtp_temporary_failure',
    );
  });

  it('accepts a lifecycle status returned after losing the markAccepted lease race', async () => {
    const { service, deliveryStore } = setup({
      acceptedOutcome: outcome({
        status: EmailDeliveryStatus.BOUNCED,
        applied: false,
      }),
    });

    await expect(service.send(message())).resolves.toBeUndefined();
    expect(deliveryStore.markAccepted).toHaveBeenCalledWith(
      DELIVERY_ID,
      LEASE_TOKEN,
    );
  });

  it('does not retry SMTP when provider acceptance could not be recorded', async () => {
    const { service } = setup({
      acceptedOutcome: outcome({
        status: EmailDeliveryStatus.PENDING,
        applied: false,
      }),
    });

    await expect(service.send(message())).rejects.toMatchObject({
      code: 'smtp_acceptance_unrecorded',
      retryable: false,
    });
  });

  it('does not retry SMTP when recording provider acceptance throws', async () => {
    const { service, deliveryStore } = setup();
    deliveryStore.markAccepted.mockRejectedValue(
      new EmailDeliveryStoreError('email_delivery_database_unavailable', true),
    );

    await expect(service.send(message())).rejects.toMatchObject({
      code: 'smtp_acceptance_unrecorded',
      retryable: false,
      message: 'Email delivery failed.',
    });
  });

  it('keeps Resend retryable when provider acceptance could not be recorded', async () => {
    const { service, deliveryStore } = setup({
      runtimeConfig: resendConfig(),
    });
    deliveryStore.markAccepted.mockRejectedValue(
      new EmailDeliveryStoreError('email_delivery_database_unavailable', true),
    );

    await expect(service.send(message())).rejects.toMatchObject({
      code: 'resend_acceptance_unrecorded',
      retryable: true,
      message: 'Email delivery failed.',
    });
  });

  it('turns a provider mismatch into the safe facade without SMTP fallback', async () => {
    const { service, resendClient, deliveryStore, integrations } = setup({
      runtimeConfig: resendConfig(),
    });
    deliveryStore.beginAttempt.mockRejectedValue(
      new EmailDeliveryStoreError('email_delivery_provider_mismatch'),
    );

    await expect(service.send(message())).rejects.toMatchObject({
      name: MailDeliveryOperationException.name,
      code: 'email_delivery_provider_mismatch',
      retryable: false,
      message: 'Email delivery failed.',
    });
    expect(resendClient.send).not.toHaveBeenCalled();
    expect(integrations.mailDelivery).toHaveBeenCalledTimes(1);
    expect(createTransportMock).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('sanitizes unexpected provider failures before logging or throwing', async () => {
    const recipient = 'private.patient@example.com';
    sendMail.mockRejectedValue(
      Object.assign(new Error(`raw provider detail for ${recipient}`), {
        name: `Failure ${recipient}`,
        code: recipient,
        command: `RCPT TO:<${recipient}>`,
      }),
    );
    const { service } = setup();

    let caught: unknown;
    try {
      await service.send(message({ to: recipient }));
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(MailDeliveryOperationException);
    expect(caught).toMatchObject({
      code: 'smtp_delivery_uncertain',
      retryable: false,
      message: 'Email delivery failed.',
    });
    const serializedError = JSON.stringify(caught);
    const logOutput = loggerError.mock.calls.flat().join(' ');
    expect(serializedError).not.toContain(recipient);
    expect(serializedError).not.toContain('raw provider detail');
    expect(logOutput).not.toContain(recipient);
    expect(logOutput).not.toContain('raw provider detail');
  });

  it('rejects sandbox SMTP supplied by a runtime integration in production before persistence', async () => {
    const { service, deliveryStore } = setup({
      configOverrides: { NODE_ENV: 'production' },
      runtimeConfig: smtpConfig({ host: 'sandbox.smtp.mailtrap.io' }),
    });

    await expect(service.send(message())).rejects.toMatchObject({
      reason: 'SANDBOX_SMTP_HOST',
    });
    expect(deliveryStore.beginAttempt).not.toHaveBeenCalled();
    expect(createTransportMock).not.toHaveBeenCalled();
  });

  it('rejects an invalid Resend From address in production before persistence', async () => {
    const { service, resendClient, deliveryStore } = setup({
      configOverrides: { NODE_ENV: 'production' },
      runtimeConfig: resendConfig({ from: 'SmartWeb <sender@example.com>' }),
    });

    await expect(service.send(message())).rejects.toMatchObject({
      reason: 'NON_PUBLIC_FROM_DOMAIN',
    });
    expect(deliveryStore.beginAttempt).not.toHaveBeenCalled();
    expect(resendClient.send).not.toHaveBeenCalled();
    expect(createTransportMock).not.toHaveBeenCalled();
  });

  type RuntimeConfig =
    ReturnType<typeof smtpConfig> | ReturnType<typeof resendConfig> | null;

  function setup(
    options: {
      configOverrides?: Record<string, string>;
      runtimeConfig?: RuntimeConfig;
      inspectResult?: ReturnType<typeof inspected> | { found: false };
      beginResult?: ReturnType<typeof beginResult>;
      dispatchOutcome?: ReturnType<typeof outcome>;
      acceptedOutcome?: ReturnType<typeof outcome>;
      failureOutcomes?: {
        retryable?: ReturnType<typeof outcome>;
        permanent?: ReturnType<typeof outcome>;
        configuration?: ReturnType<typeof outcome>;
        ambiguous?: ReturnType<typeof outcome>;
      };
    } = {},
  ) {
    const runtimeConfig =
      options.runtimeConfig === undefined
        ? smtpConfig()
        : options.runtimeConfig;
    const provider =
      runtimeConfig?.provider === 'RESEND'
        ? EmailDeliveryProvider.RESEND
        : EmailDeliveryProvider.SMTP;
    const configurationVersion = runtimeConfig?.configurationVersion ?? 11;
    const integrations = {
      mailDelivery: jest.fn().mockResolvedValue(runtimeConfig),
    };
    const resendClient = {
      send: jest.fn().mockResolvedValue('resend-message-1'),
    };
    const deliveryStore = {
      inspect: jest
        .fn()
        .mockResolvedValue(options.inspectResult ?? { found: false }),
      beginAttempt: jest
        .fn()
        .mockResolvedValue(
          options.beginResult ??
            beginResult({ provider, configurationVersion }),
        ),
      markDispatchStarted: jest.fn().mockResolvedValue(
        options.dispatchOutcome ??
          outcome({
            provider,
            configurationVersion,
            status: EmailDeliveryStatus.DISPATCHING,
          }),
      ),
      markAccepted: jest.fn().mockResolvedValue(
        options.acceptedOutcome ??
          outcome({
            provider,
            configurationVersion,
            status: EmailDeliveryStatus.ACCEPTED,
          }),
      ),
      markRetryableFailure: jest.fn().mockResolvedValue(
        options.failureOutcomes?.retryable ??
          outcome({
            provider,
            configurationVersion,
            status: EmailDeliveryStatus.PENDING,
          }),
      ),
      markPermanentFailure: jest.fn().mockResolvedValue(
        options.failureOutcomes?.permanent ??
          outcome({
            provider,
            configurationVersion,
            status: EmailDeliveryStatus.FAILED,
          }),
      ),
      markConfigurationFailure: jest.fn().mockResolvedValue(
        options.failureOutcomes?.configuration ??
          outcome({
            provider,
            configurationVersion,
            status: EmailDeliveryStatus.BLOCKED,
          }),
      ),
      markAmbiguousFailure: jest.fn().mockResolvedValue(
        options.failureOutcomes?.ambiguous ??
          outcome({
            provider,
            configurationVersion,
            status:
              provider === EmailDeliveryProvider.RESEND
                ? EmailDeliveryStatus.DISPATCHING
                : EmailDeliveryStatus.UNCERTAIN,
          }),
      ),
    };
    return {
      integrations,
      resendClient,
      deliveryStore,
      service: new MailDeliveryService(
        config(options.configOverrides),
        integrations as never,
        resendClient as never,
        deliveryStore as never,
      ),
    };
  }

  function inspected(
    overrides: Partial<{
      deliveryId: string;
      provider: EmailDeliveryProvider;
      status: EmailDeliveryStatus;
      configurationVersion: number;
      providerMessageId: string;
    }> = {},
  ) {
    return {
      found: true as const,
      deliveryId: DELIVERY_ID,
      provider: EmailDeliveryProvider.SMTP,
      status: EmailDeliveryStatus.PENDING,
      configurationVersion: 11,
      ...overrides,
    };
  }

  function beginResult(
    overrides: Partial<{
      deliveryId: string;
      provider: EmailDeliveryProvider;
      status: EmailDeliveryStatus;
      configurationVersion: number;
      shouldSend: boolean;
      leaseToken: string | undefined;
      leaseExpiresAt: Date;
      providerMessageId: string;
    }> = {},
  ) {
    return {
      deliveryId: DELIVERY_ID,
      provider: EmailDeliveryProvider.SMTP,
      status: EmailDeliveryStatus.PENDING,
      configurationVersion: 11,
      shouldSend: true,
      leaseToken: LEASE_TOKEN,
      leaseExpiresAt: new Date('2026-10-18T10:05:00.000Z'),
      ...overrides,
    };
  }

  function outcome(
    overrides: Partial<{
      deliveryId: string;
      provider: EmailDeliveryProvider;
      status: EmailDeliveryStatus;
      configurationVersion: number;
      applied: boolean;
      providerMessageId: string;
    }> = {},
  ) {
    return {
      deliveryId: DELIVERY_ID,
      provider: EmailDeliveryProvider.SMTP,
      status: EmailDeliveryStatus.PENDING,
      configurationVersion: 11,
      applied: true,
      ...overrides,
    };
  }

  function sentResendIdempotencyKey(sendMock: jest.Mock): string {
    const calls = sendMock.mock.calls as unknown[][];
    const value = calls[0]?.[1];
    if (typeof value !== 'string')
      throw new Error('Expected a Resend idempotency key.');
    return value;
  }

  function config(overrides: Record<string, string> = {}): ConfigService {
    const values: Record<string, string> = {
      NODE_ENV: 'test',
      SMTP_VERIFY_ON_START: 'true',
      ...overrides,
    };
    return {
      get: jest.fn((key: string, fallback?: string) => values[key] ?? fallback),
      getOrThrow: jest.fn((key: string) => {
        const value = values[key];
        if (!value) throw new Error(`${key} is missing.`);
        return value;
      }),
    } as unknown as ConfigService;
  }

  function smtpConfig(overrides: Record<string, unknown> = {}) {
    return {
      provider: 'SMTP' as const,
      configurationVersion: 11,
      host: 'smtp.example.com',
      port: 587,
      secure: false,
      requireTls: true,
      from: 'SmartWeb <sender@example.com>',
      username: 'user',
      password: 'password',
      ...overrides,
    };
  }

  function resendConfig(overrides: Record<string, unknown> = {}) {
    return {
      provider: 'RESEND' as const,
      configurationVersion: 11,
      from: 'SmartWeb <sender@smartweb.az>',
      replyTo: 'support@smartweb.az',
      apiKey: 're_test_api_key',
      ...overrides,
    };
  }

  function message(
    overrides: Partial<Parameters<MailDeliveryService['send']>[0]> = {},
  ) {
    return {
      idempotencyKey: 'auth-mail:job-1',
      messageType: 'VERIFY_EMAIL',
      to: 'recipient@example.com',
      subject: 'Subject',
      text: 'Message',
      html: '<p>Message</p>',
      ...overrides,
    };
  }
});
