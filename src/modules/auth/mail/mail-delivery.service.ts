import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, type Transporter } from 'nodemailer';
import {
  PlatformIntegrationsService,
  type SmtpRuntimeConfig,
} from '@/modules/integrations/services/platform-integrations.service';

@Injectable()
export class MailDeliveryService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MailDeliveryService.name);
  private transport: {
    key: string;
    from: string;
    transporter: Transporter;
  } | null = null;

  constructor(
    private readonly configService: ConfigService,
    private readonly integrations: PlatformIntegrationsService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (
      this.configService.get<string>('SMTP_VERIFY_ON_START', 'false') !== 'true'
    )
      return;
    try {
      const transport = await this.resolveTransport();
      if (!transport) return;
      await transport.transporter.verify();
      this.logger.log('SMTP transport connection verified.');
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'SMTP_STARTUP_VERIFY_FAILED',
          ...this.errorDetails(error),
        }),
      );
    }
  }

  async send(input: {
    to: string;
    subject: string;
    text: string;
    html?: string;
  }): Promise<void> {
    const transport = await this.resolveTransport();
    if (!transport) {
      this.logger.warn(
        JSON.stringify({
          event: 'MAIL_PREVIEW_SKIPPED',
          to: input.to,
          subject: input.subject,
          reason: 'SMTP_NOT_CONFIGURED',
        }),
      );
      return;
    }

    try {
      await transport.transporter.sendMail({
        from: transport.from,
        to: input.to,
        subject: input.subject,
        text: input.text,
        html: input.html,
      });
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'SMTP_SEND_FAILED',
          to: input.to,
          ...this.errorDetails(error),
        }),
      );
      throw error;
    }
  }

  private async resolveTransport(): Promise<{
    from: string;
    transporter: Transporter;
  } | null> {
    const config = await this.integrations.smtp();
    if (!config) return null;

    const key = this.transportKey(config);
    if (this.transport?.key === key) return this.transport;
    this.transport?.transporter.close();
    this.transport = {
      key,
      from: config.from,
      transporter: createTransport({
        host: config.host,
        port: config.port,
        secure: config.secure,
        requireTLS: config.requireTls,
        auth: { user: config.username, pass: config.password },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
      }),
    };
    return this.transport;
  }

  private transportKey(config: SmtpRuntimeConfig): string {
    return [
      config.host,
      config.port,
      config.secure,
      config.requireTls,
      config.from,
      config.username,
      config.password,
    ].join('|');
  }

  private errorDetails(error: unknown): Record<string, unknown> {
    if (!(error instanceof Error)) return { message: 'Unknown SMTP error.' };
    const smtpError = error as Error & {
      code?: unknown;
      responseCode?: unknown;
      command?: unknown;
    };
    return {
      message: smtpError.message,
      ...(typeof smtpError.code === 'string' ? { code: smtpError.code } : {}),
      ...(typeof smtpError.responseCode === 'number'
        ? { responseCode: smtpError.responseCode }
        : {}),
      ...(typeof smtpError.command === 'string'
        ? { command: smtpError.command }
        : {}),
    };
  }
}
