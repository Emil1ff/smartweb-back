import { validateEnvironment } from '@/config/validation/environment.validation';

describe('validateEnvironment', () => {
  it('applies safe development defaults', () => {
    const env = validateEnvironment({ NODE_ENV: 'test' });
    expect(env.API_PREFIX).toBe('api');
    expect(env.DEFAULT_LANGUAGE).toBe('az');
    expect(env.JWT_ACCESS_EXPIRES_IN).toBe('15m');
    expect(env.FILE_MAX_SIZE_BYTES).toBe(String(10 * 1024 * 1024));
    expect(env.FILE_APPLICATION_QUOTA_BYTES).toBe(String(1024 * 1024 * 1024));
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
    expect(() => validateEnvironment({ NODE_ENV: 'production' })).toThrow(
      'DATABASE_URL',
    );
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
