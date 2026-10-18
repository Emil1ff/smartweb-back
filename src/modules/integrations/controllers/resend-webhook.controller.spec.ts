/* eslint-disable @typescript-eslint/unbound-method */
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { IS_PUBLIC_KEY } from '@/common/constants/auth.constants';
import { ResendWebhookController } from '@/modules/integrations/controllers/resend-webhook.controller';

describe('ResendWebhookController', () => {
  it('is public, bounded and forwards the exact raw bytes and Svix headers', async () => {
    const result = { received: true, duplicate: false, applied: true } as const;
    const webhooks = { ingest: jest.fn().mockResolvedValue(result) };
    const controller = new ResendWebhookController(webhooks as never);
    const rawBody = Buffer.from('{"type":"email.sent"}');
    const request = {
      rawBody,
      headers: {
        'svix-id': 'msg_123',
        'svix-timestamp': '1234567890',
        'svix-signature': 'v1,signature',
      },
    } as unknown as RawBodyRequest<Request>;

    await expect(controller.ingest(request)).resolves.toBe(result);
    expect(webhooks.ingest).toHaveBeenCalledWith(rawBody, {
      svixId: 'msg_123',
      svixTimestamp: '1234567890',
      svixSignature: 'v1,signature',
    });
    expect(
      Reflect.getMetadata(
        IS_PUBLIC_KEY,
        ResendWebhookController.prototype.ingest,
      ),
    ).toBe(true);
    expect(
      Reflect.getMetadata(
        'THROTTLER:LIMITdefault',
        ResendWebhookController.prototype.ingest,
      ),
    ).toBe(1_000);
    expect(
      Reflect.getMetadata(
        'THROTTLER:TTLdefault',
        ResendWebhookController.prototype.ingest,
      ),
    ).toBe(60_000);
  });
});
