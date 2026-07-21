import { validateEnvironment } from '@/config/validation/environment.validation';

describe('validateEnvironment', () => {
  it('applies safe development defaults', () => {
    const env = validateEnvironment({ NODE_ENV: 'test' });
    expect(env.API_PREFIX).toBe('api');
    expect(env.DEFAULT_LANGUAGE).toBe('az');
    expect(env.JWT_ACCESS_EXPIRES_IN).toBe('15m');
  });

  it('rejects an unsupported language', () => {
    expect(() =>
      validateEnvironment({ NODE_ENV: 'test', DEFAULT_LANGUAGE: 'de' }),
    ).toThrow('DEFAULT_LANGUAGE');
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
