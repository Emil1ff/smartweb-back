import { Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from '@/common/decorators/public.decorator';
import { ResendWebhookService } from '@/modules/integrations/services/resend-webhook.service';

@ApiTags('Email webhooks')
@Controller('webhooks/email/resend')
export class ResendWebhookController {
  constructor(private readonly webhooks: ResendWebhookService) {}

  @Public()
  @Post()
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 1_000, ttl: 60_000 } })
  @ApiOperation({ summary: 'Receive and verify Resend delivery events' })
  ingest(@Req() request: RawBodyRequest<Request>) {
    return this.webhooks.ingest(request.rawBody, {
      svixId: request.headers['svix-id'],
      svixTimestamp: request.headers['svix-timestamp'],
      svixSignature: request.headers['svix-signature'],
    });
  }
}
