import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';

export interface IntegrationCredentialEnvelope {
  credentialsCiphertext: string;
  credentialsIv: string;
  credentialsAuthTag: string;
  credentialFingerprint: string;
  credentialMask: string;
}

@Injectable()
export class IntegrationCredentialVaultService {
  constructor(private readonly config: ConfigService) {}

  encrypt(
    context: string,
    credentials: Record<string, string>,
  ): IntegrationCredentialEnvelope {
    const normalized = Object.fromEntries(
      Object.entries(credentials)
        .filter(([, value]) => typeof value === 'string' && value.trim())
        .map(([key, value]) => [key, value.trim()]),
    );
    const serialized = JSON.stringify(normalized);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key(), iv);
    cipher.setAAD(Buffer.from(context));
    const encrypted = Buffer.concat([
      cipher.update(serialized, 'utf8'),
      cipher.final(),
    ]);
    const secret = Object.values(normalized)[0] ?? '';
    return {
      credentialsCiphertext: encrypted.toString('base64url'),
      credentialsIv: iv.toString('base64url'),
      credentialsAuthTag: cipher.getAuthTag().toString('base64url'),
      credentialFingerprint: createHash('sha256')
        .update(serialized)
        .digest('hex'),
      credentialMask: secret
        ? `${'*'.repeat(Math.min(Math.max(secret.length - 4, 4), 12))}${secret.slice(-4)}`
        : 'configured',
    };
  }

  decrypt(
    context: string,
    envelope: {
      credentialsCiphertext: string | null;
      credentialsIv: string | null;
      credentialsAuthTag: string | null;
    },
  ): Record<string, string> | undefined {
    if (
      !envelope.credentialsCiphertext ||
      !envelope.credentialsIv ||
      !envelope.credentialsAuthTag
    )
      return undefined;
    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.key(),
      Buffer.from(envelope.credentialsIv, 'base64url'),
    );
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(Buffer.from(envelope.credentialsAuthTag, 'base64url'));
    return JSON.parse(
      Buffer.concat([
        decipher.update(
          Buffer.from(envelope.credentialsCiphertext, 'base64url'),
        ),
        decipher.final(),
      ]).toString('utf8'),
    ) as Record<string, string>;
  }

  private key(): Buffer {
    const value =
      this.config.get<string>('PLATFORM_SECRETS_MASTER_KEY') ??
      this.config.get<string>('TWO_FACTOR_ENCRYPTION_KEY');
    if (!value || !/^[a-f0-9]{64}$/i.test(value))
      throw new ServiceUnavailableException({
        code: 'PLATFORM_SECRET_VAULT_NOT_CONFIGURED',
        message:
          'Configure a 64-character PLATFORM_SECRETS_MASTER_KEY before storing integration credentials.',
      });
    return Buffer.from(value, 'hex');
  }
}
