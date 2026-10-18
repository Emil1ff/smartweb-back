import { Injectable } from '@nestjs/common';

const RESEND_EMAILS_ENDPOINT = 'https://api.resend.com/emails';
const RESEND_REQUEST_TIMEOUT_MS = 10_000;

const SAFE_RESEND_ERROR_CODES = new Set([
  'application_error',
  'concurrent_idempotent_requests',
  'internal_server_error',
  'invalid_access',
  'invalid_idempotent_request',
  'invalid_idempotency_key',
  'invalid_parameter',
  'invalid_region',
  'method_not_allowed',
  'missing_api_key',
  'missing_required_field',
  'not_found',
  'rate_limit_exceeded',
  'restricted_api_key',
  'validation_error',
]);

export interface ResendEmailRequest {
  from: string;
  to: string | readonly string[];
  subject: string;
  text?: string;
  html?: string;
  reply_to?: string | readonly string[];
}

export class ResendClientError extends Error {
  readonly status?: number;
  readonly code: string;
  readonly retryable: boolean;

  constructor(input: { status?: number; code: string; retryable: boolean }) {
    super('Resend email delivery failed.');
    this.name = 'ResendClientError';
    this.status = input.status;
    this.code = input.code;
    this.retryable = input.retryable;
  }
}

@Injectable()
export class ResendClient {
  async send(
    apiKey: string,
    idempotencyKey: string,
    request: ResendEmailRequest,
  ): Promise<string> {
    this.assertApiKey(apiKey);
    this.assertIdempotencyKey(idempotencyKey);

    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      RESEND_REQUEST_TIMEOUT_MS,
    );

    let response: Response;
    let body: unknown;
    try {
      response = await fetch(RESEND_EMAILS_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify({
          from: request.from,
          to: request.to,
          subject: request.subject,
          ...(request.text === undefined ? {} : { text: request.text }),
          ...(request.html === undefined ? {} : { html: request.html }),
          ...(request.reply_to === undefined
            ? {}
            : { reply_to: request.reply_to }),
        }),
        signal: controller.signal,
      });
      body = await this.safeJson(response, controller.signal);
    } catch {
      throw new ResendClientError({
        code: controller.signal.aborted
          ? 'resend_timeout'
          : 'resend_network_error',
        retryable: true,
      });
    } finally {
      clearTimeout(timeout);
    }

    if (!response.ok) {
      const code = this.errorCode(body, response.status);
      throw new ResendClientError({
        status: response.status,
        code,
        retryable: this.isRetryable(response.status, code),
      });
    }

    const providerMessageId = this.providerMessageId(body);
    if (!providerMessageId) {
      throw new ResendClientError({
        status: response.status,
        code: 'resend_invalid_response',
        retryable: true,
      });
    }
    return providerMessageId;
  }

  private assertApiKey(apiKey: string): void {
    if (
      !apiKey ||
      apiKey !== apiKey.trim() ||
      apiKey.length > 4096 ||
      /[\r\n]/.test(apiKey)
    ) {
      throw new ResendClientError({
        code: 'invalid_api_key',
        retryable: false,
      });
    }
  }

  private assertIdempotencyKey(idempotencyKey: string): void {
    if (
      !idempotencyKey ||
      idempotencyKey.length > 256 ||
      /[\r\n]/.test(idempotencyKey)
    ) {
      throw new ResendClientError({
        code: 'invalid_idempotency_key',
        retryable: false,
      });
    }
  }

  private async safeJson(
    response: Response,
    signal: AbortSignal,
  ): Promise<unknown> {
    try {
      return (await response.json()) as unknown;
    } catch (error) {
      if (signal.aborted) throw error;
      return undefined;
    }
  }

  private providerMessageId(body: unknown): string | undefined {
    if (!body || typeof body !== 'object') return undefined;
    const id = (body as Record<string, unknown>).id;
    if (typeof id !== 'string') return undefined;
    const normalized = id.trim();
    if (!normalized || normalized.length > 255 || /[\r\n]/.test(normalized))
      return undefined;
    return normalized;
  }

  private errorCode(body: unknown, status: number): string {
    if (body && typeof body === 'object') {
      const record = body as Record<string, unknown>;
      const value = record.name ?? record.code;
      if (typeof value === 'string') {
        const normalized = value.trim().toLowerCase();
        if (SAFE_RESEND_ERROR_CODES.has(normalized)) return normalized;
      }
    }
    return `resend_http_${status}`;
  }

  private isRetryable(status: number, code: string): boolean {
    return (
      status === 408 ||
      status === 429 ||
      (status >= 500 && status < 600) ||
      (status === 409 && code === 'concurrent_idempotent_requests')
    );
  }
}
