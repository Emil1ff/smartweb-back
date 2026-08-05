import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const request = host.switchToHttp().getRequest<Request>();
    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;
    if (status === 500) {
      const error = exception instanceof Error ? exception : undefined;
      this.logger.error(
        error?.message ?? 'Unhandled non-error exception',
        error?.stack,
      );
    }
    const body =
      exception instanceof HttpException ? exception.getResponse() : null;
    const rawMessage =
      typeof body === 'string'
        ? body
        : body && typeof body === 'object' && 'message' in body
          ? (body as { message: string | string[] }).message
          : 'Internal server error.';
    const code =
      body && typeof body === 'object' && 'code' in body
        ? String(body.code)
        : status === 500
          ? 'INTERNAL_ERROR'
          : 'HTTP_ERROR';
    const errors = Array.isArray(rawMessage) ? rawMessage : [];
    const checks =
      body && typeof body === 'object' && 'checks' in body
        ? body.checks
        : undefined;

    response.status(status).json({
      success: false,
      statusCode: status,
      code,
      message: Array.isArray(rawMessage) ? 'Validation failed.' : rawMessage,
      errors,
      ...(checks ? { checks } : {}),
      path: request.url,
      requestId: request.headers['x-request-id'] ?? null,
      timestamp: new Date().toISOString(),
    });
  }
}
