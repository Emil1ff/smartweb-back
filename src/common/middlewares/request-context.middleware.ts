import { Injectable, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { RequestContextService } from '@/common/interfaces/request-context.service';

@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  constructor(private readonly contextService: RequestContextService) {}

  use(request: Request, response: Response, next: NextFunction): void {
    const suppliedId = request.header('x-request-id');
    const requestId =
      suppliedId && suppliedId.length <= 128 ? suppliedId : randomUUID();
    request.headers['x-request-id'] = requestId;
    response.setHeader('x-request-id', requestId);
    const localeMatch = request.originalUrl?.match(
      /^\/api\/(az|en|ru)(?:\/|$)/,
    );
    this.contextService.run(
      {
        requestId,
        ip: request.ip || null,
        userAgent: request.header('user-agent') ?? null,
        locale: localeMatch?.[1] ?? null,
        workspaceId: null,
        applicationId: null,
      },
      next,
    );
  }
}
