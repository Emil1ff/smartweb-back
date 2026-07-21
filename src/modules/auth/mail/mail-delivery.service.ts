import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, type Transporter } from 'nodemailer';

@Injectable()
export class MailDeliveryService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MailDeliveryService.name);
  private readonly transporter: Transporter | null;

  constructor(private readonly configService: ConfigService) {
    const enabled =
      this.configService.get<string>('SMTP_ENABLED', 'false') === 'true';
    const host = this.configService.get<string>('SMTP_HOST');
    this.transporter =
      enabled && host
        ? createTransport({
            host,
            port: Number(this.configService.get<string>('SMTP_PORT', '587')),
            secure:
              this.configService.get<string>('SMTP_SECURE', 'false') === 'true',
            requireTLS:
              this.configService.get<string>('SMTP_REQUIRE_TLS', 'false') ===
              'true',
            auth: {
              user: this.configService.getOrThrow<string>('SMTP_USER'),
              pass: this.configService.getOrThrow<string>('SMTP_PASSWORD'),
            },
            connectionTimeout: 10_000,
            greetingTimeout: 10_000,
            socketTimeout: 20_000,
          })
        : null;
  }

  async onApplicationBootstrap(): Promise<void> {
    if (
      !this.transporter ||
      this.configService.get<string>('SMTP_VERIFY_ON_START', 'false') !== 'true'
    )
      return;
    try {
      await this.transporter.verify();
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
    if (!this.transporter) {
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
      await this.transporter.sendMail({
        from: this.configService.get<string>(
          'SMTP_FROM',
          'no-reply@smartweb.local',
        ),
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
