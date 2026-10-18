import {
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailDeliveryProvider, EmailDeliveryStatus } from '@prisma/client';
import { createHash } from 'node:crypto';
import { createTransport, type Transporter } from 'nodemailer';
import {
  assertProductionMailConfiguration,
  assertProductionMailSender,
  ProductionMailConfigurationError,
  type ProductionMailConfigurationIssue,
} from '@/config/validation/environment.validation';
import {
  ResendClient,
  ResendClientError,
} from '@/modules/integrations/clients/resend.client';
import {
  type BeginEmailDeliveryAttemptResult,
  type EmailDeliveryOutcomeResult,
  type EmailDeliveryPayload,
  EmailDeliveryStoreError,
  EmailDeliveryStoreService,
} from '@/modules/integrations/services/email-delivery-store.service';
import {
  PlatformIntegrationsService,
  type MailDeliveryRuntimeConfig,
  type ResendRuntimeConfig,
  type SmtpRuntimeConfig,
} from '@/modules/integrations/services/platform-integrations.service';

type MailDeliveryUnavailableReason =
  'SMTP_NOT_CONFIGURED' | ProductionMailConfigurationIssue;

type MailMessage = {
  idempotencyKey: string;
  messageType: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
};

type ProviderFailure = {
  code: string;
  retryable: boolean;
  configuration: boolean;
  ambiguous: boolean;
};

const ACCEPTED_DELIVERY_STATUSES = new Set<EmailDeliveryStatus>([
  EmailDeliveryStatus.ACCEPTED,
  EmailDeliveryStatus.SENT,
  EmailDeliveryStatus.DELAYED,
  EmailDeliveryStatus.DELIVERED,
  EmailDeliveryStatus.BOUNCED,
  EmailDeliveryStatus.COMPLAINED,
  EmailDeliveryStatus.SUPPRESSED,
]);

const RESEND_CONFIGURATION_ERROR_CODES = new Set([
  'invalid_access',
  'invalid_api_key',
  'invalid_region',
  'missing_api_key',
  'restricted_api_key',
  // Resend uses this broad code for sender/domain validation as well as
  // message fields. Blocking is safer than permanently poisoning the job.
  'validation_error',
]);

const RESEND_AMBIGUOUS_ERROR_CODES = new Set([
  'resend_invalid_response',
  'resend_network_error',
  'resend_timeout',
  'resend_unexpected_failure',
]);

const SMTP_CONFIGURATION_RESPONSE_CODES = new Set([530, 534, 535, 538]);
const SMTP_CONFIGURATION_ERROR_CODES = new Set([
  'EAUTH',
  'ETLS',
  'ECERT',
  'ESECURITY',
]);
const SMTP_CONNECTION_SETUP_ERROR_CODES = new Set([
  'EDNS',
  'EAI_AGAIN',
  'ENOTFOUND',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);
const SMTP_CONNECTION_OUTCOME_ERROR_CODES = new Set([
  'ETIMEDOUT',
  'ECONNECTION',
  'ECONNRESET',
  'ESOCKET',
]);
const SMTP_PRE_DATA_COMMANDS = new Set([
  'CONN',
  'EHLO',
  'HELO',
  'AUTH',
  'MAIL FROM',
  'RCPT TO',
]);

export class MailDeliveryUnavailableException extends ServiceUnavailableException {
  constructor(readonly reason: MailDeliveryUnavailableReason) {
    super({
      statusCode: HttpStatus.SERVICE_UNAVAILABLE,
      error: 'Service Unavailable',
      code: 'MAIL_DELIVERY_UNAVAILABLE',
      message: 'Email delivery is temporarily unavailable.',
      reason,
    });
  }
}

/**
 * A sanitized provider/ledger failure that lets the queue distinguish a
 * transient outage from a request that can never succeed unchanged.
 */
export class MailDeliveryOperationException extends Error {
  readonly code: string;
  readonly retryable: boolean;

  constructor(input: { code: string; retryable: boolean }) {
    super('Email delivery failed.');
    this.name = MailDeliveryOperationException.name;
    this.code = input.code;
    this.retryable = input.retryable;
  }
}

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
    private readonly resendClient: ResendClient,
    private readonly deliveryStore: EmailDeliveryStoreService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (
      this.configService.get<string>('SMTP_VERIFY_ON_START', 'false') !== 'true'
    )
      return;
    try {
      const config = await this.requireDeliveryConfig();
      this.assertProductionConfiguration(config);
      if (config.provider !== 'SMTP') {
        this.logger.log('Resend email delivery configuration resolved.');
        return;
      }
      const transport = this.requireTransport(config);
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

  async send(input: MailMessage): Promise<void> {
    let provider: MailDeliveryRuntimeConfig['provider'] | undefined;
    try {
      const inspection = await this.ledger(() =>
        this.deliveryStore.inspect({
          idempotencyKey: input.idempotencyKey,
          messageType: input.messageType,
          payload: this.semanticPayload(input),
        }),
      );
      if (inspection.found) {
        provider = inspection.provider;
        if (ACCEPTED_DELIVERY_STATUSES.has(inspection.status)) return;
        if (
          inspection.status === EmailDeliveryStatus.FAILED ||
          inspection.status === EmailDeliveryStatus.UNCERTAIN
        )
          this.resolveStoredStatus(inspection.status);
      }

      const config = await this.requireDeliveryConfig();
      provider = config.provider;
      this.assertProductionConfiguration(config);

      const payload = this.deliveryPayload(config, input);
      const attempt = await this.ledger(() =>
        this.deliveryStore.beginAttempt({
          provider:
            config.provider === 'RESEND'
              ? EmailDeliveryProvider.RESEND
              : EmailDeliveryProvider.SMTP,
          configurationVersion: config.configurationVersion,
          idempotencyKey: input.idempotencyKey,
          messageType: input.messageType,
          payload,
        }),
      );

      if (!attempt.shouldSend) {
        this.resolveStoredStatus(attempt.status);
        return;
      }
      const leaseToken = attempt.leaseToken;
      if (!leaseToken)
        throw new MailDeliveryOperationException({
          code: 'email_delivery_lease_missing',
          retryable: true,
        });

      if (config.provider === 'RESEND') {
        await this.sendWithResend(
          config,
          input.idempotencyKey,
          payload,
          attempt,
          leaseToken,
        );
        return;
      }
      await this.sendWithSmtp(config, payload, attempt, leaseToken);
    } catch (error) {
      const safeError = this.safeSendError(error);
      this.logger.error(
        JSON.stringify({
          event: provider ? `${provider}_SEND_FAILED` : 'EMAIL_SEND_FAILED',
          ...this.errorDetails(safeError),
        }),
      );
      throw safeError;
    }
  }

  private resolveTransport(config: SmtpRuntimeConfig): {
    from: string;
    transporter: Transporter;
  } {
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

  private requireTransport(config: SmtpRuntimeConfig): {
    from: string;
    transporter: Transporter;
  } {
    return this.resolveTransport(config);
  }

  private async requireDeliveryConfig(): Promise<MailDeliveryRuntimeConfig> {
    const config = await this.integrations.mailDelivery();
    if (!config)
      throw new MailDeliveryUnavailableException('SMTP_NOT_CONFIGURED');
    return config;
  }

  private assertProductionConfiguration(
    config: MailDeliveryRuntimeConfig,
  ): void {
    if (this.configService.get<string>('NODE_ENV') !== 'production') return;
    try {
      if (config.provider === 'SMTP') assertProductionMailConfiguration(config);
      else assertProductionMailSender(config.from);
    } catch (error) {
      if (error instanceof ProductionMailConfigurationError)
        throw new MailDeliveryUnavailableException(error.issue);
      throw error;
    }
  }

  private async sendWithResend(
    config: ResendRuntimeConfig,
    logicalIdempotencyKey: string,
    payload: EmailDeliveryPayload,
    attempt: BeginEmailDeliveryAttemptResult,
    leaseToken: string,
  ): Promise<void> {
    if (!(await this.authorizeDispatch(attempt, leaseToken))) return;

    let providerMessageId: string;
    try {
      providerMessageId = await this.resendClient.send(
        config.apiKey,
        this.resendIdempotencyKey(
          logicalIdempotencyKey,
          attempt.configurationVersion,
        ),
        payload,
      );
    } catch (error) {
      const failure = this.classifyResendFailure(error);
      const outcome = await this.recordFailure(
        attempt.deliveryId,
        leaseToken,
        failure,
      );
      if (!outcome.applied) {
        if (ACCEPTED_DELIVERY_STATUSES.has(outcome.status)) return;
        this.resolveStoredStatus(outcome.status);
      }
      throw new MailDeliveryOperationException(failure);
    }

    let outcome: EmailDeliveryOutcomeResult;
    try {
      outcome = await this.ledger(() =>
        this.deliveryStore.markAccepted(
          attempt.deliveryId,
          leaseToken,
          providerMessageId,
        ),
      );
    } catch {
      throw new MailDeliveryOperationException({
        code: 'resend_acceptance_unrecorded',
        retryable: true,
      });
    }
    this.resolveAcceptedOutcome(outcome);
  }

  private async sendWithSmtp(
    config: SmtpRuntimeConfig,
    payload: EmailDeliveryPayload,
    attempt: BeginEmailDeliveryAttemptResult,
    leaseToken: string,
  ): Promise<void> {
    let transport: { from: string; transporter: Transporter };
    try {
      // Nodemailer transport construction performs no network I/O. Build it
      // before crossing the dispatch boundary so local setup failures remain
      // safe to retry.
      transport = this.requireTransport(config);
    } catch (error) {
      const failure = this.classifySmtpSetupFailure(error);
      const outcome = await this.recordFailure(
        attempt.deliveryId,
        leaseToken,
        failure,
      );
      if (!outcome.applied) {
        if (ACCEPTED_DELIVERY_STATUSES.has(outcome.status)) return;
        this.resolveStoredStatus(outcome.status);
      }
      throw new MailDeliveryOperationException(failure);
    }

    if (!(await this.authorizeDispatch(attempt, leaseToken))) return;

    try {
      await transport.transporter.sendMail({
        from: transport.from,
        to: payload.to,
        subject: payload.subject,
        text: payload.text,
        html: payload.html,
      });
    } catch (error) {
      const failure = this.classifySmtpFailure(error);
      const outcome = await this.recordFailure(
        attempt.deliveryId,
        leaseToken,
        failure,
      );
      if (!outcome.applied) {
        if (ACCEPTED_DELIVERY_STATUSES.has(outcome.status)) return;
        this.resolveStoredStatus(outcome.status);
      }
      throw new MailDeliveryOperationException(failure);
    }

    let outcome: EmailDeliveryOutcomeResult;
    try {
      outcome = await this.ledger(() =>
        this.deliveryStore.markAccepted(attempt.deliveryId, leaseToken),
      );
    } catch {
      throw new MailDeliveryOperationException({
        code: 'smtp_acceptance_unrecorded',
        retryable: false,
      });
    }
    if (ACCEPTED_DELIVERY_STATUSES.has(outcome.status)) return;
    throw new MailDeliveryOperationException({
      code: 'smtp_acceptance_unrecorded',
      retryable: false,
    });
  }

  private semanticPayload(input: MailMessage): {
    to: string;
    subject: string;
    text: string;
    html?: string;
  } {
    return {
      to: input.to,
      subject: input.subject,
      text: input.text,
      ...(input.html === undefined ? {} : { html: input.html }),
    };
  }

  private deliveryPayload(
    config: MailDeliveryRuntimeConfig,
    input: MailMessage,
  ): EmailDeliveryPayload {
    return {
      from: config.from,
      to: input.to,
      subject: input.subject,
      text: input.text,
      ...(input.html === undefined ? {} : { html: input.html }),
      ...(config.provider === 'RESEND' && config.replyTo
        ? { reply_to: config.replyTo }
        : {}),
    };
  }

  private async recordFailure(
    deliveryId: string,
    leaseToken: string,
    failure: ProviderFailure,
  ): Promise<EmailDeliveryOutcomeResult> {
    if (failure.ambiguous)
      return this.ledger(() =>
        this.deliveryStore.markAmbiguousFailure(
          deliveryId,
          leaseToken,
          failure.code,
        ),
      );
    if (failure.configuration)
      return this.ledger(() =>
        this.deliveryStore.markConfigurationFailure(
          deliveryId,
          leaseToken,
          failure.code,
        ),
      );
    if (failure.retryable)
      return this.ledger(() =>
        this.deliveryStore.markRetryableFailure(
          deliveryId,
          leaseToken,
          failure.code,
        ),
      );
    return this.ledger(() =>
      this.deliveryStore.markPermanentFailure(
        deliveryId,
        leaseToken,
        failure.code,
      ),
    );
  }

  private classifyResendFailure(error: unknown): ProviderFailure {
    if (!(error instanceof ResendClientError))
      return {
        code: 'resend_unexpected_failure',
        retryable: true,
        configuration: false,
        ambiguous: true,
      };
    const code = this.safeFailureCode(error.code, 'resend_provider_error');
    const configuration =
      error.status === 401 ||
      error.status === 403 ||
      RESEND_CONFIGURATION_ERROR_CODES.has(code);
    if (configuration)
      return {
        code,
        retryable: true,
        configuration: true,
        ambiguous: false,
      };

    const ambiguous =
      RESEND_AMBIGUOUS_ERROR_CODES.has(code) ||
      error.status === 408 ||
      (error.status === 409 && code === 'concurrent_idempotent_requests') ||
      (error.status !== undefined && error.status >= 500);
    if (ambiguous)
      return {
        code,
        retryable: true,
        configuration: false,
        ambiguous: true,
      };

    return {
      code,
      retryable: error.retryable,
      configuration: false,
      ambiguous: false,
    };
  }

  private classifySmtpFailure(error: unknown): ProviderFailure {
    const value =
      error && typeof error === 'object'
        ? (error as {
            code?: unknown;
            responseCode?: unknown;
            command?: unknown;
          })
        : {};
    const code =
      typeof value.code === 'string' ? value.code.trim().toUpperCase() : '';
    const responseCode =
      typeof value.responseCode === 'number' ? value.responseCode : undefined;
    const command =
      typeof value.command === 'string'
        ? value.command.trim().toUpperCase()
        : '';

    if (SMTP_CONFIGURATION_RESPONSE_CODES.has(responseCode ?? 0))
      return {
        code: 'smtp_configuration_failed',
        retryable: true,
        configuration: true,
        ambiguous: false,
      };

    if (responseCode !== undefined && responseCode >= 400 && responseCode < 500)
      return {
        code: 'smtp_temporary_failure',
        retryable: true,
        configuration: false,
        ambiguous: false,
      };

    if (
      SMTP_CONFIGURATION_ERROR_CODES.has(code) ||
      code.startsWith('CERT_') ||
      code.includes('SELF_SIGNED_CERT') ||
      code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'
    )
      return {
        code: 'smtp_configuration_failed',
        retryable: true,
        configuration: true,
        ambiguous: false,
      };

    if (
      ['EENVELOPE', 'EMESSAGE'].includes(code) ||
      (responseCode !== undefined && responseCode >= 500 && responseCode < 600)
    )
      return {
        code: 'smtp_permanent_rejection',
        retryable: false,
        configuration: false,
        ambiguous: false,
      };

    if (SMTP_CONNECTION_SETUP_ERROR_CODES.has(code))
      return {
        code: 'smtp_temporary_failure',
        retryable: true,
        configuration: false,
        ambiguous: false,
      };

    if (
      SMTP_CONNECTION_OUTCOME_ERROR_CODES.has(code) &&
      this.isPreDataSmtpCommand(command)
    )
      return {
        code: 'smtp_temporary_failure',
        retryable: true,
        configuration: false,
        ambiguous: false,
      };

    return {
      code: 'smtp_delivery_uncertain',
      retryable: false,
      configuration: false,
      ambiguous: true,
    };
  }

  private classifySmtpSetupFailure(error: unknown): ProviderFailure {
    const classified = this.classifySmtpFailure(error);
    if (classified.configuration) return classified;
    return {
      code: 'smtp_transport_initialization_failed',
      retryable: true,
      configuration: false,
      ambiguous: false,
    };
  }

  private async authorizeDispatch(
    attempt: BeginEmailDeliveryAttemptResult,
    leaseToken: string,
  ): Promise<boolean> {
    const outcome = await this.ledger(() =>
      this.deliveryStore.markDispatchStarted(attempt.deliveryId, leaseToken),
    );
    if (outcome.applied && outcome.status === EmailDeliveryStatus.DISPATCHING)
      return true;
    if (ACCEPTED_DELIVERY_STATUSES.has(outcome.status)) return false;
    this.resolveStoredStatus(outcome.status);
    return false;
  }

  private resolveAcceptedOutcome(outcome: EmailDeliveryOutcomeResult): void {
    if (ACCEPTED_DELIVERY_STATUSES.has(outcome.status)) return;
    this.resolveStoredStatus(outcome.status);
  }

  private resolveStoredStatus(status: EmailDeliveryStatus): void {
    if (ACCEPTED_DELIVERY_STATUSES.has(status)) return;
    if (
      status === EmailDeliveryStatus.PENDING ||
      status === EmailDeliveryStatus.DISPATCHING
    )
      throw new MailDeliveryOperationException({
        code: 'email_delivery_attempt_in_progress',
        retryable: true,
      });
    if (status === EmailDeliveryStatus.BLOCKED)
      throw new MailDeliveryOperationException({
        code: 'email_delivery_configuration_blocked',
        retryable: true,
      });
    if (status === EmailDeliveryStatus.UNCERTAIN)
      throw new MailDeliveryOperationException({
        code: 'email_delivery_outcome_uncertain',
        retryable: false,
      });
    if (status === EmailDeliveryStatus.FAILED)
      throw new MailDeliveryOperationException({
        code: 'email_delivery_previously_failed',
        retryable: false,
      });
    throw new MailDeliveryOperationException({
      code: 'email_delivery_status_invalid',
      retryable: false,
    });
  }

  private async ledger<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof EmailDeliveryStoreError)
        throw new MailDeliveryOperationException(error);
      throw error;
    }
  }

  private resendIdempotencyKey(
    logicalIdempotencyKey: string,
    configurationVersion: number,
  ): string {
    const digest = createHash('sha256')
      .update('smartweb-email:v1\0', 'utf8')
      .update(EmailDeliveryProvider.RESEND, 'utf8')
      .update('\0', 'utf8')
      .update(String(configurationVersion), 'utf8')
      .update('\0', 'utf8')
      .update(logicalIdempotencyKey, 'utf8')
      .digest('hex');
    return `smartweb-email-v1-${digest}`;
  }

  private safeSendError(error: unknown): Error {
    if (
      error instanceof MailDeliveryUnavailableException ||
      error instanceof MailDeliveryOperationException
    )
      return error;
    if (error instanceof EmailDeliveryStoreError)
      return new MailDeliveryOperationException(error);
    return new MailDeliveryOperationException({
      code: 'email_delivery_internal_error',
      retryable: true,
    });
  }

  private transportKey(config: SmtpRuntimeConfig): string {
    return createHash('sha256')
      .update(
        JSON.stringify({
          configurationVersion: config.configurationVersion,
          host: config.host,
          port: config.port,
          secure: config.secure,
          requireTls: config.requireTls,
          from: config.from,
          username: config.username,
          password: config.password,
        }),
        'utf8',
      )
      .digest('hex');
  }

  private isPreDataSmtpCommand(command: string): boolean {
    if (SMTP_PRE_DATA_COMMANDS.has(command)) return true;
    return command.startsWith('AUTH ') || command.startsWith('RCPT TO');
  }

  private safeFailureCode(value: string, fallback: string): string {
    const normalized = value.trim().toLowerCase();
    return /^[a-z][a-z0-9_]{0,99}$/.test(normalized) ? normalized : fallback;
  }

  private errorDetails(error: unknown): Record<string, unknown> {
    if (!(error instanceof Error))
      return { message: 'Email operation failed.' };
    if (error instanceof MailDeliveryUnavailableException)
      return {
        message: 'Email operation failed.',
        errorType: MailDeliveryUnavailableException.name,
        code: 'MAIL_DELIVERY_UNAVAILABLE',
        reason: error.reason,
      };
    if (error instanceof MailDeliveryOperationException)
      return {
        message: 'Email operation failed.',
        errorType: MailDeliveryOperationException.name,
        code: error.code,
        retryable: error.retryable,
      };
    const smtpError = error as Error & {
      code?: unknown;
      responseCode?: unknown;
      command?: unknown;
    };
    const code = this.knownSmtpCode(smtpError.code);
    const command = this.knownSmtpCommand(smtpError.command);
    const errorType = ['Error', 'SMTPConnectionError'].includes(smtpError.name)
      ? smtpError.name
      : 'Error';
    return {
      message: 'Email operation failed.',
      errorType,
      ...(code ? { code } : {}),
      ...(typeof smtpError.responseCode === 'number'
        ? { responseCode: smtpError.responseCode }
        : {}),
      ...(command ? { command } : {}),
    };
  }

  private knownSmtpCode(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const code = value.trim().toUpperCase();
    return [
      'EAUTH',
      'ETLS',
      'ECERT',
      'ESECURITY',
      'ETIMEDOUT',
      'ECONNECTION',
      'ECONNRESET',
      'ECONNREFUSED',
      'EAI_AGAIN',
      'ENOTFOUND',
      'EHOSTUNREACH',
      'ENETUNREACH',
      'ESOCKET',
      'EDNS',
      'EENVELOPE',
      'EMESSAGE',
    ].includes(code)
      ? code
      : null;
  }

  private knownSmtpCommand(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const command = value.trim().toUpperCase();
    return [
      'CONN',
      'EHLO',
      'HELO',
      'AUTH',
      'MAIL FROM',
      'RCPT TO',
      'DATA',
    ].includes(command)
      ? command
      : null;
  }
}
