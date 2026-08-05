import { ConfigService } from '@nestjs/config';
import { CredentialVaultService } from '@/modules/billing/services/credential-vault.service';

describe('CredentialVaultService', () => {
  const masterKey = 'ab'.repeat(32);
  const config = {
    get: jest.fn((key: string) =>
      key === 'PLATFORM_SECRETS_MASTER_KEY' ? masterKey : undefined,
    ),
  } as unknown as ConfigService;
  const vault = new CredentialVaultService(config);

  it('encrypts provider secrets, exposes only a mask and decrypts internally', () => {
    const encrypted = vault.encrypt('TEST_PROVIDER', {
      secretKey: 'sk_test_123456789',
      webhookSecret: 'whsec_987654321',
    });

    expect(encrypted.credentialsCiphertext).not.toContain('sk_test');
    expect(encrypted.credentialMask).toBe('************6789');
    expect(vault.decrypt('TEST_PROVIDER', encrypted)).toEqual({
      secretKey: 'sk_test_123456789',
      webhookSecret: 'whsec_987654321',
    });
  });

  it('binds ciphertext to the provider key through authenticated data', () => {
    const encrypted = vault.encrypt('PROVIDER_A', {
      secretKey: 'secret-value',
    });
    expect(() => vault.decrypt('PROVIDER_B', encrypted)).toThrow();
  });
});
