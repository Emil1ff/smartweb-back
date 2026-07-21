import { createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

type Payload = { assetId: string; applicationId: string; exp: number };

@Injectable()
export class FileAccessTokenService {
  private readonly secret: string;
  readonly defaultTtl: number;

  constructor(config: ConfigService) {
    this.secret = config.getOrThrow<string>('storage.signingSecret');
    this.defaultTtl = config.get<number>('storage.signedUrlTtlSeconds', 300);
  }

  create(assetId: string, applicationId: string, ttlSeconds = this.defaultTtl) {
    const encoded = Buffer.from(
      JSON.stringify({
        assetId,
        applicationId,
        exp: Math.floor(Date.now() / 1000) + ttlSeconds,
      } satisfies Payload),
    ).toString('base64url');
    return `${encoded}.${this.signature(encoded)}`;
  }

  verify(token: string, applicationId: string): Payload {
    const [encoded, signature] = token.split('.');
    if (!encoded || !signature) return this.invalid();
    const expected = Buffer.from(this.signature(encoded));
    const received = Buffer.from(signature);
    if (
      expected.length !== received.length ||
      !timingSafeEqual(expected, received)
    )
      return this.invalid();
    try {
      const payload = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf8'),
      ) as Payload;
      if (
        payload.applicationId !== applicationId ||
        payload.exp <= Math.floor(Date.now() / 1000)
      )
        return this.invalid();
      return payload;
    } catch {
      return this.invalid();
    }
  }

  private signature(value: string) {
    return createHmac('sha256', this.secret).update(value).digest('base64url');
  }

  private invalid(): never {
    throw new UnauthorizedException({
      code: 'FILE_ACCESS_TOKEN_INVALID',
      message: 'File access token is invalid or expired.',
    });
  }
}
