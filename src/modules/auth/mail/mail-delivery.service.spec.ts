import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport } from 'nodemailer';
import { MailDeliveryService } from '@/modules/auth/mail/mail-delivery.service';

jest.mock('nodemailer', () => ({ createTransport: jest.fn() }));

describe('MailDeliveryService', () => {
  const createTransportMock = createTransport as jest.MockedFunction<
    typeof createTransport
  >;
  let verify: jest.Mock;
  let sendMail: jest.Mock;
  let loggerError: jest.SpyInstance;

  beforeEach(() => {
    verify = jest.fn();
    sendMail = jest.fn();
    createTransportMock.mockReturnValue({
      verify,
      sendMail,
    } as never);
    loggerError = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('keeps the application alive when startup verification fails', async () => {
    const error = Object.assign(new Error('SMTP quota reached'), {
      code: 'EAUTH',
      responseCode: 535,
      command: 'AUTH PLAIN',
    });
    verify.mockRejectedValue(error);
    const service = new MailDeliveryService(config(), integrations());

    await expect(service.onApplicationBootstrap()).resolves.toBeUndefined();
    expect(loggerError).toHaveBeenCalledWith(
      expect.stringContaining('SMTP_STARTUP_VERIFY_FAILED'),
    );
  });

  it('returns delivery failures to BullMQ so the job can retry', async () => {
    const error = Object.assign(new Error('SMTP quota reached'), {
      code: 'EAUTH',
      responseCode: 535,
    });
    sendMail.mockRejectedValue(error);
    const service = new MailDeliveryService(config(), integrations());

    await expect(
      service.send({
        to: 'recipient@example.com',
        subject: 'Subject',
        text: 'Message',
      }),
    ).rejects.toBe(error);
    expect(loggerError).toHaveBeenCalledWith(
      expect.stringContaining('SMTP_SEND_FAILED'),
    );
  });

  function config(): ConfigService {
    const values: Record<string, string> = {
      SMTP_ENABLED: 'true',
      SMTP_HOST: 'smtp.example.com',
      SMTP_PORT: '587',
      SMTP_SECURE: 'false',
      SMTP_REQUIRE_TLS: 'true',
      SMTP_VERIFY_ON_START: 'true',
      SMTP_USER: 'user',
      SMTP_PASSWORD: 'password',
      SMTP_FROM: 'SmartWeb <sender@example.com>',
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

  function integrations() {
    return {
      smtp: jest.fn().mockResolvedValue({
        host: 'smtp.example.com',
        port: 587,
        secure: false,
        requireTls: true,
        from: 'SmartWeb <sender@example.com>',
        username: 'user',
        password: 'password',
      }),
    };
  }
});
