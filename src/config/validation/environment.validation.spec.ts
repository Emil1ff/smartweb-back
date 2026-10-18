import { validateEnvironment } from '@/config/validation/environment.validation';

describe('validateEnvironment', () => {
  it('applies safe development defaults', () => {
    const env = validateEnvironment({ NODE_ENV: 'test' });
    expect(env.API_PREFIX).toBe('api');
    expect(env.DEFAULT_LANGUAGE).toBe('az');
    expect(env.JWT_ACCESS_EXPIRES_IN).toBe('15m');
    expect(env.FILE_MAX_SIZE_BYTES).toBe(String(10 * 1024 * 1024));
    expect(env.FILE_APPLICATION_QUOTA_BYTES).toBe(String(1024 * 1024 * 1024));
    expect(env.PLATFORM_ACCOUNT_SIMULATED_CHECKOUT_ENABLED).toBe('false');
    expect(env.RETENTION_EMAIL_DELIVERY_DAYS).toBe('90');
    expect(env.RETENTION_EMAIL_EVENT_DAYS).toBe('180');
    expect(env.SMTP_CONFIGURATION_VERSION).toBe('1');
    expect(env.EMAIL_DELIVERY_HASH_KEY).toMatch(/^[a-f0-9]{64}$/);
    expect(env.EMAIL_DELIVERY_HASH_KEY_VERSION).toBe('1');
    expect(env.EMAIL_DELIVERY_HASH_PREVIOUS_KEYS).toBe('{}');
  });

  it.each([
    ['RETENTION_EMAIL_DELIVERY_DAYS', '0'],
    ['RETENTION_EMAIL_EVENT_DAYS', '3651'],
  ])('rejects an out-of-range email retention value for %s', (name, value) => {
    expect(() =>
      validateEnvironment({ NODE_ENV: 'test', [name]: value }),
    ).toThrow(`${name} must be between 1 and 3650.`);
  });

  it('allows simulated account checkout only through an explicit non-production flag', () => {
    const env = validateEnvironment({
      NODE_ENV: 'test',
      PLATFORM_ACCOUNT_SIMULATED_CHECKOUT_ENABLED: 'true',
    });
    expect(env.PLATFORM_ACCOUNT_SIMULATED_CHECKOUT_ENABLED).toBe('true');
  });

  it('rejects invalid simulated account checkout flags', () => {
    expect(() =>
      validateEnvironment({
        NODE_ENV: 'test',
        PLATFORM_ACCOUNT_SIMULATED_CHECKOUT_ENABLED: 'yes',
      }),
    ).toThrow(
      'PLATFORM_ACCOUNT_SIMULATED_CHECKOUT_ENABLED must be true or false.',
    );
  });

  it('rejects simulated account checkout in production', () => {
    expect(() =>
      validateEnvironment({
        NODE_ENV: 'production',
        PLATFORM_ACCOUNT_SIMULATED_CHECKOUT_ENABLED: 'true',
      }),
    ).toThrow(
      'PLATFORM_ACCOUNT_SIMULATED_CHECKOUT_ENABLED cannot be true in production.',
    );
  });

  it('rejects an application file quota below the upload limit', () => {
    expect(() =>
      validateEnvironment({
        NODE_ENV: 'test',
        FILE_MAX_SIZE_BYTES: '2048',
        FILE_APPLICATION_QUOTA_BYTES: '1024',
      }),
    ).toThrow('FILE_APPLICATION_QUOTA_BYTES');
  });

  it('rejects an unsupported language', () => {
    expect(() =>
      validateEnvironment({ NODE_ENV: 'test', DEFAULT_LANGUAGE: 'de' }),
    ).toThrow('DEFAULT_LANGUAGE');
  });

  it('normalizes and validates the platform base domain', () => {
    const env = validateEnvironment({
      NODE_ENV: 'test',
      PLATFORM_BASE_DOMAIN: 'Apps.Example.COM.',
    });
    expect(env.PLATFORM_BASE_DOMAIN).toBe('apps.example.com');
    expect(() =>
      validateEnvironment({
        NODE_ENV: 'test',
        PLATFORM_BASE_DOMAIN: 'https://apps.example.com/path',
      }),
    ).toThrow('PLATFORM_BASE_DOMAIN');
  });

  it('requires production secrets', () => {
    expect(() =>
      validateEnvironment({
        NODE_ENV: 'production',
        APP_FRONTEND_URL: 'https://app.smartweb.dev',
      }),
    ).toThrow('DATABASE_URL');
  });

  it('requires a dedicated delivery hash key in production', () => {
    expect(() =>
      validateEnvironment({
        NODE_ENV: 'production',
        APP_FRONTEND_URL: 'https://app.smartweb.dev',
        DATABASE_URL: 'postgresql://smartweb:secret@db:5432/smartweb',
        JWT_ACCESS_SECRET: 'a'.repeat(32),
        JWT_REFRESH_SECRET: 'b'.repeat(32),
        TWO_FACTOR_ENCRYPTION_KEY: 'c'.repeat(64),
        PLATFORM_SECRETS_MASTER_KEY: 'd'.repeat(64),
      }),
    ).toThrow('EMAIL_DELIVERY_HASH_KEY is required.');
  });

  it('rejects a malformed delivery hash key in every environment', () => {
    expect(() =>
      validateEnvironment({
        NODE_ENV: 'test',
        EMAIL_DELIVERY_HASH_KEY: 'not-a-64-character-hex-secret',
      }),
    ).toThrow(
      'EMAIL_DELIVERY_HASH_KEY must contain exactly 64 hexadecimal characters.',
    );
  });

  it('validates the versioned previous delivery hash-key ring', () => {
    const oldKey = 'ab'.repeat(32);
    expect(
      validateEnvironment({
        NODE_ENV: 'test',
        EMAIL_DELIVERY_HASH_KEY_VERSION: '2',
        EMAIL_DELIVERY_HASH_PREVIOUS_KEYS: JSON.stringify({ 1: oldKey }),
      }).EMAIL_DELIVERY_HASH_PREVIOUS_KEYS,
    ).toBe(JSON.stringify({ 1: oldKey }));

    expect(() =>
      validateEnvironment({
        NODE_ENV: 'test',
        EMAIL_DELIVERY_HASH_KEY_VERSION: '2',
        EMAIL_DELIVERY_HASH_PREVIOUS_KEYS: JSON.stringify({ 2: oldKey }),
      }),
    ).toThrow(
      'EMAIL_DELIVERY_HASH_PREVIOUS_KEYS versions must be lower than the current hash-key version.',
    );
    expect(() =>
      validateEnvironment({
        NODE_ENV: 'test',
        EMAIL_DELIVERY_HASH_KEY_VERSION: '2',
        EMAIL_DELIVERY_HASH_PREVIOUS_KEYS: JSON.stringify({ 3: oldKey }),
      }),
    ).toThrow(
      'EMAIL_DELIVERY_HASH_PREVIOUS_KEYS versions must be lower than the current hash-key version.',
    );
    expect(() =>
      validateEnvironment({
        NODE_ENV: 'test',
        EMAIL_DELIVERY_HASH_PREVIOUS_KEYS: 'not-json',
      }),
    ).toThrow('EMAIL_DELIVERY_HASH_PREVIOUS_KEYS must be a JSON object');
  });

  it.each([
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    '0'.repeat(64),
  ])('rejects a public or low-entropy production delivery hash key', (key) => {
    expect(() =>
      validateEnvironment({
        NODE_ENV: 'production',
        APP_FRONTEND_URL: 'https://app.smartweb.dev',
        DATABASE_URL: 'postgresql://smartweb:secret@db:5432/smartweb',
        JWT_ACCESS_SECRET: 'a'.repeat(32),
        JWT_REFRESH_SECRET: 'b'.repeat(32),
        TWO_FACTOR_ENCRYPTION_KEY: 'c'.repeat(64),
        PLATFORM_SECRETS_MASTER_KEY: 'd'.repeat(64),
        EMAIL_DELIVERY_HASH_KEY: key,
      }),
    ).toThrow(
      'EMAIL_DELIVERY_HASH_KEY must be a unique high-entropy production secret.',
    );
  });

  it('requires HTTPS for the production frontend without depending on Google OAuth', () => {
    expect(() =>
      validateEnvironment({
        NODE_ENV: 'production',
        APP_FRONTEND_URL: 'http://app.smartweb.dev',
        GOOGLE_OAUTH_ENABLED: 'false',
      }),
    ).toThrow('APP_FRONTEND_URL must use HTTPS in production.');
  });

  it('rejects known sandbox SMTP hosts in production', () => {
    expect(() =>
      validateEnvironment({
        NODE_ENV: 'production',
        APP_FRONTEND_URL: 'https://app.smartweb.dev',
        SMTP_ENABLED: 'true',
        SMTP_HOST: 'SANDBOX.SMTP.MAILTRAP.IO.',
        SMTP_USER: 'sender',
        SMTP_PASSWORD: 'password',
        SMTP_FROM: 'SmartWeb <mail@smartweb.dev>',
      }),
    ).toThrow('SMTP_HOST cannot use a sandbox SMTP service in production.');
  });

  it.each([
    'SmartWeb <no-reply@example.com>',
    'SmartWeb <no-reply@smartweb.local>',
    'SmartWeb <no-reply@YOUR_DOMAIN>',
    'SmartWeb <onboarding@resend.dev>',
  ])('rejects non-production From addresses: %s', (from) => {
    expect(() =>
      validateEnvironment({
        NODE_ENV: 'production',
        APP_FRONTEND_URL: 'https://app.smartweb.dev',
        SMTP_ENABLED: 'true',
        SMTP_HOST: 'smtp.resend.com',
        SMTP_USER: 'resend',
        SMTP_PASSWORD: 'password',
        SMTP_FROM: from,
      }),
    ).toThrow(/SMTP_FROM must/);
  });

  it('requires complete SMTP credentials when SMTP is enabled', () => {
    expect(() =>
      validateEnvironment({ NODE_ENV: 'test', SMTP_ENABLED: 'true' }),
    ).toThrow('SMTP_HOST');
  });

  it('accepts Gmail STARTTLS SMTP settings', () => {
    const env = validateEnvironment({
      NODE_ENV: 'test',
      SMTP_ENABLED: 'true',
      SMTP_HOST: 'smtp.gmail.com',
      SMTP_PORT: '587',
      SMTP_SECURE: 'false',
      SMTP_REQUIRE_TLS: 'true',
      SMTP_USER: 'sender@example.com',
      SMTP_PASSWORD: 'app-password',
      SMTP_FROM: 'SmartWeb <sender@example.com>',
    });
    expect(env.SMTP_ENABLED).toBe('true');
    expect(env.SMTP_REQUIRE_TLS).toBe('true');
  });

  it('allows SMTP to be explicitly disabled when host settings are present', () => {
    const env = validateEnvironment({
      NODE_ENV: 'test',
      SMTP_ENABLED: 'false',
      SMTP_HOST: 'smtp.example.com',
    });
    expect(env.SMTP_ENABLED).toBe('false');
  });

  it('rejects invalid SMTP boolean settings', () => {
    expect(() =>
      validateEnvironment({ NODE_ENV: 'test', SMTP_ENABLED: 'yes' }),
    ).toThrow('SMTP_ENABLED must be true or false.');
  });

  it.each(['0', '2147483648', '1.5'])(
    'rejects invalid SMTP configuration version %s',
    (value) => {
      expect(() =>
        validateEnvironment({
          NODE_ENV: 'test',
          SMTP_CONFIGURATION_VERSION: value,
        }),
      ).toThrow('SMTP_CONFIGURATION_VERSION must be between 1 and 2147483647.');
    },
  );

  it('rejects implicit TLS on the STARTTLS port', () => {
    expect(() =>
      validateEnvironment({
        NODE_ENV: 'test',
        SMTP_HOST: 'smtp.example.com',
        SMTP_PORT: '587',
        SMTP_SECURE: 'true',
        SMTP_USER: 'sender',
        SMTP_PASSWORD: 'password',
        SMTP_FROM: 'sender@example.com',
      }),
    ).toThrow('SMTP_SECURE');
  });
});
