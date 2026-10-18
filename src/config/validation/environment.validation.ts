const ENVIRONMENTS = ['development', 'test', 'production'] as const;
const LANGUAGES = ['az', 'en', 'ru'] as const;
type Environment = Record<string, string | undefined>;

const SANDBOX_SMTP_HOSTS = new Set(['sandbox.smtp.mailtrap.io']);
const PLACEHOLDER_MAIL_DOMAINS = ['example.com', 'example.net', 'example.org'];
// Provider-owned onboarding senders are useful for a first dashboard test but
// are not a production identity for SmartWeb or its customers.
const SHARED_ONBOARDING_MAIL_DOMAINS = ['resend.dev'];
const NON_PUBLIC_MAIL_DOMAIN_SUFFIXES = [
  '.example',
  '.internal',
  '.invalid',
  '.lan',
  '.local',
  '.localhost',
  '.test',
];
const DEVELOPMENT_EMAIL_DELIVERY_HASH_KEY =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

export type ProductionMailConfigurationIssue =
  'INVALID_FROM_ADDRESS' | 'NON_PUBLIC_FROM_DOMAIN' | 'SANDBOX_SMTP_HOST';

const PRODUCTION_MAIL_CONFIGURATION_MESSAGES: Record<
  ProductionMailConfigurationIssue,
  string
> = {
  INVALID_FROM_ADDRESS:
    'SMTP_FROM must contain a valid email address in production.',
  NON_PUBLIC_FROM_DOMAIN:
    'SMTP_FROM must use a non-placeholder public domain in production.',
  SANDBOX_SMTP_HOST:
    'SMTP_HOST cannot use a sandbox SMTP service in production.',
};

export class ProductionMailConfigurationError extends Error {
  constructor(readonly issue: ProductionMailConfigurationIssue) {
    super(PRODUCTION_MAIL_CONFIGURATION_MESSAGES[issue]);
    this.name = ProductionMailConfigurationError.name;
  }
}

export function assertProductionMailConfiguration(input: {
  host: string;
  from: string;
}): void {
  const host = input.host.trim().toLowerCase().replace(/\.$/, '');
  if (SANDBOX_SMTP_HOSTS.has(host))
    throw new ProductionMailConfigurationError('SANDBOX_SMTP_HOST');

  assertProductionMailSender(input.from);
}

export function assertProductionMailSender(from: string): void {
  const domain = mailDomain(from);
  if (!domain)
    throw new ProductionMailConfigurationError('INVALID_FROM_ADDRESS');
  if (!isPublicMailDomain(domain))
    throw new ProductionMailConfigurationError('NON_PUBLIC_FROM_DOMAIN');
}

function mailDomain(from: string): string | null {
  if (/[\r\n]/.test(from)) return null;
  const trimmed = from.trim();
  const bracketedAddress = trimmed.match(/<\s*([^<>]+)\s*>$/)?.[1];
  const address = (bracketedAddress ?? trimmed).trim();
  const match = address.match(/^[^@\s<>]+@([^@\s<>]+)$/);
  return match?.[1].toLowerCase().replace(/\.$/, '') ?? null;
}

function isPublicMailDomain(domain: string): boolean {
  if (
    !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(
      domain,
    )
  )
    return false;
  if (
    [...PLACEHOLDER_MAIL_DOMAINS, ...SHARED_ONBOARDING_MAIL_DOMAINS].some(
      (placeholder) =>
        domain === placeholder || domain.endsWith(`.${placeholder}`),
    )
  )
    return false;
  return !NON_PUBLIC_MAIL_DOMAIN_SUFFIXES.some((suffix) =>
    domain.endsWith(suffix),
  );
}

function requireValue(value: string | undefined, name: string): string {
  if (!value?.trim()) throw new Error(`${name} is required.`);
  return value.trim();
}

function validateDuration(value: string, name: string): string {
  if (!/^\d+[smhd]$/.test(value))
    throw new Error(`${name} must use a value such as 15m, 24h or 30d.`);
  return value;
}

function validateEmailDeliveryPreviousHashKeys(
  raw: string,
  currentVersion: number,
  production: boolean,
): string {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error(
      'EMAIL_DELIVERY_HASH_PREVIOUS_KEYS must be a JSON object of version to 64-hex key.',
    );
  }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(
      'EMAIL_DELIVERY_HASH_PREVIOUS_KEYS must be a JSON object of version to 64-hex key.',
    );

  for (const [rawVersion, key] of Object.entries(value)) {
    const version = Number(rawVersion);
    if (
      !/^[1-9][0-9]*$/.test(rawVersion) ||
      !Number.isSafeInteger(version) ||
      version > 2_147_483_647 ||
      typeof key !== 'string' ||
      !/^[a-f0-9]{64}$/i.test(key)
    )
      throw new Error(
        'EMAIL_DELIVERY_HASH_PREVIOUS_KEYS must be a JSON object of version to 64-hex key.',
      );
    if (version >= currentVersion)
      throw new Error(
        'EMAIL_DELIVERY_HASH_PREVIOUS_KEYS versions must be lower than the current hash-key version.',
      );
    if (
      production &&
      (key.toLowerCase() === DEVELOPMENT_EMAIL_DELIVERY_HASH_KEY ||
        /^([a-f0-9])\1{63}$/i.test(key))
    )
      throw new Error(
        'EMAIL_DELIVERY_HASH_PREVIOUS_KEYS must contain only high-entropy production secrets.',
      );
  }
  return raw;
}

export function validateEnvironment(input: Environment): Environment {
  const env = { ...input };
  const nodeEnv = env.NODE_ENV ?? 'development';
  if (!ENVIRONMENTS.includes(nodeEnv as (typeof ENVIRONMENTS)[number]))
    throw new Error('NODE_ENV must be development, test or production.');
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('PORT must be an integer between 1 and 65535.');
  const language = env.DEFAULT_LANGUAGE ?? 'az';
  if (!LANGUAGES.includes(language as (typeof LANGUAGES)[number]))
    throw new Error('DEFAULT_LANGUAGE must be az, en or ru.');
  const simulatedAccountCheckout =
    env.PLATFORM_ACCOUNT_SIMULATED_CHECKOUT_ENABLED ?? 'false';
  if (
    simulatedAccountCheckout !== 'true' &&
    simulatedAccountCheckout !== 'false'
  )
    throw new Error(
      'PLATFORM_ACCOUNT_SIMULATED_CHECKOUT_ENABLED must be true or false.',
    );
  if (nodeEnv === 'production' && simulatedAccountCheckout === 'true')
    throw new Error(
      'PLATFORM_ACCOUNT_SIMULATED_CHECKOUT_ENABLED cannot be true in production.',
    );

  env.NODE_ENV = nodeEnv;
  env.PORT = String(port);
  env.API_PREFIX = (env.API_PREFIX ?? 'api').replace(/^\/+|\/+$/g, '');
  env.DEFAULT_LANGUAGE = language;
  env.PLATFORM_ACCOUNT_SIMULATED_CHECKOUT_ENABLED = simulatedAccountCheckout;
  const platformBaseDomain = (env.PLATFORM_BASE_DOMAIN ?? 'localhost')
    .trim()
    .toLowerCase()
    .replace(/\.$/, '');
  if (
    platformBaseDomain.length > 253 ||
    (platformBaseDomain !== 'localhost' &&
      !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(
        platformBaseDomain,
      ))
  )
    throw new Error('PLATFORM_BASE_DOMAIN must be a valid hostname.');
  env.PLATFORM_BASE_DOMAIN = platformBaseDomain;
  env.JWT_ACCESS_EXPIRES_IN = validateDuration(
    env.JWT_ACCESS_EXPIRES_IN ?? '15m',
    'JWT_ACCESS_EXPIRES_IN',
  );
  env.JWT_REFRESH_EXPIRES_IN = validateDuration(
    env.JWT_REFRESH_EXPIRES_IN ?? '30d',
    'JWT_REFRESH_EXPIRES_IN',
  );
  const maxAttempts = Number(env.AUTH_MAX_FAILED_LOGIN_ATTEMPTS ?? 5);
  const lockoutMinutes = Number(env.AUTH_LOCKOUT_MINUTES ?? 15);
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 100)
    throw new Error(
      'AUTH_MAX_FAILED_LOGIN_ATTEMPTS must be between 1 and 100.',
    );
  if (
    !Number.isInteger(lockoutMinutes) ||
    lockoutMinutes < 1 ||
    lockoutMinutes > 10080
  )
    throw new Error('AUTH_LOCKOUT_MINUTES must be between 1 and 10080.');
  env.AUTH_MAX_FAILED_LOGIN_ATTEMPTS = String(maxAttempts);
  env.AUTH_LOCKOUT_MINUTES = String(lockoutMinutes);

  const verificationMinutes = Number(
    env.AUTH_EMAIL_VERIFICATION_EXPIRES_MINUTES ?? 15,
  );
  const resendSeconds = Number(
    env.AUTH_EMAIL_VERIFICATION_RESEND_SECONDS ?? 60,
  );
  const redisPort = Number(env.REDIS_PORT ?? 6379);
  const authzCacheTtl = Number(env.AUTHZ_CACHE_TTL_SECONDS ?? 60);
  if (!Number.isInteger(verificationMinutes) || verificationMinutes < 1)
    throw new Error(
      'AUTH_EMAIL_VERIFICATION_EXPIRES_MINUTES must be positive.',
    );
  if (!Number.isInteger(resendSeconds) || resendSeconds < 1)
    throw new Error('AUTH_EMAIL_VERIFICATION_RESEND_SECONDS must be positive.');
  if (!Number.isInteger(redisPort) || redisPort < 1 || redisPort > 65535)
    throw new Error('REDIS_PORT must be a valid port.');
  if (
    !Number.isInteger(authzCacheTtl) ||
    authzCacheTtl < 5 ||
    authzCacheTtl > 3600
  )
    throw new Error('AUTHZ_CACHE_TTL_SECONDS must be between 5 and 3600.');
  env.AUTH_EMAIL_VERIFICATION_EXPIRES_MINUTES = String(verificationMinutes);
  env.AUTH_EMAIL_VERIFICATION_RESEND_SECONDS = String(resendSeconds);
  env.REDIS_HOST ??= '127.0.0.1';
  env.REDIS_PORT = String(redisPort);
  env.AUTHZ_CACHE_TTL_SECONDS = String(authzCacheTtl);
  const boundedInteger = (
    name: string,
    fallback: number,
    minimum: number,
    maximum: number,
  ) => {
    const value = Number(env[name] ?? fallback);
    if (!Number.isInteger(value) || value < minimum || value > maximum)
      throw new Error(`${name} must be between ${minimum} and ${maximum}.`);
    env[name] = String(value);
  };
  boundedInteger('HEALTH_CHECK_TIMEOUT_MS', 2000, 250, 10000);
  boundedInteger('OUTBOX_POLL_INTERVAL_MS', 600, 100, 60000);
  boundedInteger('OUTBOX_LOCK_TIMEOUT_MS', 30000, 5000, 300000);
  boundedInteger('OUTBOX_MAX_ATTEMPTS', 8, 1, 100);
  boundedInteger('RETENTION_INTERVAL_MS', 3600000, 60000, 86400000);
  boundedInteger('RETENTION_AUTH_DAYS', 30, 1, 3650);
  boundedInteger('RETENTION_INVITATION_DAYS', 30, 1, 3650);
  boundedInteger('RETENTION_PREVIEW_DAYS', 7, 1, 3650);
  boundedInteger('RETENTION_OUTBOX_DAYS', 30, 1, 3650);
  boundedInteger('RETENTION_AUDIT_DAYS', 365, 30, 3650);
  boundedInteger('RETENTION_LOGIN_HISTORY_DAYS', 180, 7, 3650);
  boundedInteger('RETENTION_DELETED_FILE_DAYS', 7, 1, 3650);
  boundedInteger('RETENTION_EMAIL_DELIVERY_DAYS', 90, 1, 3650);
  boundedInteger('RETENTION_EMAIL_EVENT_DAYS', 180, 1, 3650);
  boundedInteger('SMTP_CONFIGURATION_VERSION', 1, 1, 2_147_483_647);
  boundedInteger('EMAIL_DELIVERY_HASH_KEY_VERSION', 1, 1, 2_147_483_647);
  boundedInteger('DOMAIN_VERIFICATION_COOLDOWN_SECONDS', 30, 5, 3600);
  env.PLATFORM_BASE_DOMAIN ??= 'localhost';
  env.DOMAIN_CNAME_TARGET ??= `domains.${env.PLATFORM_BASE_DOMAIN}`;
  if (
    !/^(?=.{1,253}$)(?!-)(?:[a-z0-9-]+\.)*[a-z0-9-]+$/i.test(
      env.DOMAIN_CNAME_TARGET,
    )
  )
    throw new Error('DOMAIN_CNAME_TARGET must be a valid hostname.');
  if (
    env.PLATFORM_SECRETS_MASTER_KEY !== undefined &&
    !/^[a-f0-9]{64}$/i.test(env.PLATFORM_SECRETS_MASTER_KEY)
  )
    throw new Error(
      'PLATFORM_SECRETS_MASTER_KEY must contain exactly 64 hexadecimal characters.',
    );
  if (
    env.EMAIL_DELIVERY_HASH_KEY !== undefined &&
    !/^[a-f0-9]{64}$/i.test(env.EMAIL_DELIVERY_HASH_KEY)
  )
    throw new Error(
      'EMAIL_DELIVERY_HASH_KEY must contain exactly 64 hexadecimal characters.',
    );
  env.EMAIL_DELIVERY_HASH_PREVIOUS_KEYS = validateEmailDeliveryPreviousHashKeys(
    env.EMAIL_DELIVERY_HASH_PREVIOUS_KEYS ?? '{}',
    Number(env.EMAIL_DELIVERY_HASH_KEY_VERSION),
    nodeEnv === 'production',
  );
  const fileMaxSize = Number(env.FILE_MAX_SIZE_BYTES ?? 10 * 1024 * 1024);
  const fileUrlTtl = Number(env.FILE_SIGNED_URL_TTL_SECONDS ?? 300);
  const fileApplicationQuota = Number(
    env.FILE_APPLICATION_QUOTA_BYTES ?? 1024 * 1024 * 1024,
  );
  if (
    !Number.isInteger(fileMaxSize) ||
    fileMaxSize < 1024 ||
    fileMaxSize > 100 * 1024 * 1024
  )
    throw new Error('FILE_MAX_SIZE_BYTES must be between 1 KiB and 100 MiB.');
  if (!Number.isInteger(fileUrlTtl) || fileUrlTtl < 30 || fileUrlTtl > 3600)
    throw new Error('FILE_SIGNED_URL_TTL_SECONDS must be between 30 and 3600.');
  if (
    !Number.isSafeInteger(fileApplicationQuota) ||
    fileApplicationQuota < fileMaxSize ||
    fileApplicationQuota > 1024 * 1024 * 1024 * 1024
  )
    throw new Error(
      'FILE_APPLICATION_QUOTA_BYTES must be at least FILE_MAX_SIZE_BYTES and at most 1 TiB.',
    );
  env.FILE_STORAGE_ROOT ??= '.storage/files';
  env.FILE_MAX_SIZE_BYTES = String(fileMaxSize);
  env.FILE_APPLICATION_QUOTA_BYTES = String(fileApplicationQuota);
  env.FILE_SIGNED_URL_TTL_SECONDS = String(fileUrlTtl);
  env.APP_FRONTEND_URL ??= 'http://localhost:3001';
  let frontendUrl: URL;
  try {
    frontendUrl = new URL(env.APP_FRONTEND_URL);
  } catch {
    throw new Error('APP_FRONTEND_URL must be a valid absolute URL.');
  }
  if (nodeEnv === 'production' && frontendUrl.protocol !== 'https:')
    throw new Error('APP_FRONTEND_URL must use HTTPS in production.');
  const passwordResetMinutes = Number(
    env.AUTH_PASSWORD_RESET_EXPIRES_MINUTES ?? 15,
  );
  const passwordResetResendSeconds = Number(
    env.AUTH_PASSWORD_RESET_RESEND_SECONDS ?? 60,
  );
  if (!Number.isInteger(passwordResetMinutes) || passwordResetMinutes < 1)
    throw new Error('AUTH_PASSWORD_RESET_EXPIRES_MINUTES must be positive.');
  if (
    !Number.isInteger(passwordResetResendSeconds) ||
    passwordResetResendSeconds < 1
  )
    throw new Error('AUTH_PASSWORD_RESET_RESEND_SECONDS must be positive.');
  env.AUTH_PASSWORD_RESET_EXPIRES_MINUTES = String(passwordResetMinutes);
  env.AUTH_PASSWORD_RESET_RESEND_SECONDS = String(passwordResetResendSeconds);

  const smtpEnabled =
    env.SMTP_ENABLED === undefined
      ? Boolean(env.SMTP_HOST?.trim())
      : env.SMTP_ENABLED === 'true';
  const smtpPort = Number(env.SMTP_PORT ?? 587);
  const smtpSecure = env.SMTP_SECURE === 'true';
  const smtpRequireTls = env.SMTP_REQUIRE_TLS === 'true';
  const smtpVerifyOnStart = env.SMTP_VERIFY_ON_START === 'true';
  if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535)
    throw new Error('SMTP_PORT must be a valid port.');
  for (const [name, value] of [
    ['SMTP_ENABLED', env.SMTP_ENABLED],
    ['SMTP_SECURE', env.SMTP_SECURE],
    ['SMTP_REQUIRE_TLS', env.SMTP_REQUIRE_TLS],
    ['SMTP_VERIFY_ON_START', env.SMTP_VERIFY_ON_START],
  ] as const) {
    if (value !== undefined && value !== 'true' && value !== 'false')
      throw new Error(`${name} must be true or false.`);
  }
  env.SMTP_ENABLED = String(smtpEnabled);
  env.SMTP_PORT = String(smtpPort);
  env.SMTP_SECURE = String(smtpSecure);
  env.SMTP_REQUIRE_TLS = String(smtpRequireTls);
  env.SMTP_VERIFY_ON_START = String(smtpVerifyOnStart);
  if (smtpEnabled) {
    env.SMTP_HOST = requireValue(env.SMTP_HOST, 'SMTP_HOST');
    env.SMTP_USER = requireValue(env.SMTP_USER, 'SMTP_USER');
    env.SMTP_PASSWORD = requireValue(env.SMTP_PASSWORD, 'SMTP_PASSWORD');
    env.SMTP_FROM = requireValue(env.SMTP_FROM, 'SMTP_FROM');
    if (smtpSecure && smtpPort === 587)
      throw new Error('SMTP_SECURE must be false when SMTP_PORT is 587.');
    if (nodeEnv === 'production')
      assertProductionMailConfiguration({
        host: env.SMTP_HOST,
        from: env.SMTP_FROM,
      });
  }

  const googleEnabled = env.GOOGLE_OAUTH_ENABLED === 'true';
  const googleStateTtl = Number(env.GOOGLE_OAUTH_STATE_TTL_SECONDS ?? 600);
  if (
    !Number.isInteger(googleStateTtl) ||
    googleStateTtl < 60 ||
    googleStateTtl > 1800
  )
    throw new Error(
      'GOOGLE_OAUTH_STATE_TTL_SECONDS must be between 60 and 1800.',
    );
  env.GOOGLE_OAUTH_ENABLED = String(googleEnabled);
  env.GOOGLE_OAUTH_STATE_TTL_SECONDS = String(googleStateTtl);
  env.GOOGLE_CALLBACK_URL ??=
    'http://localhost:3000/api/az/auth/google/callback';
  if (googleEnabled) {
    env.GOOGLE_CLIENT_ID = requireValue(
      env.GOOGLE_CLIENT_ID,
      'GOOGLE_CLIENT_ID',
    );
    env.GOOGLE_CLIENT_SECRET = requireValue(
      env.GOOGLE_CLIENT_SECRET,
      'GOOGLE_CLIENT_SECRET',
    );
    const callback = new URL(env.GOOGLE_CALLBACK_URL);
    if (callback.protocol !== 'https:' && callback.hostname !== 'localhost')
      throw new Error('GOOGLE_CALLBACK_URL must use HTTPS outside localhost.');
    if (!callback.pathname.endsWith('/auth/google/callback'))
      throw new Error(
        'GOOGLE_CALLBACK_URL must end with /auth/google/callback.',
      );
  }
  env.TWO_FACTOR_ENCRYPTION_KEY ??=
    '8b4b6f6f3f8bd912225f95162054275676f18e2423e9f325735f9f076c61ae1e';
  if (!/^[a-fA-F0-9]{64}$/.test(env.TWO_FACTOR_ENCRYPTION_KEY))
    throw new Error(
      'TWO_FACTOR_ENCRYPTION_KEY must contain 64 hexadecimal characters.',
    );
  const twoFactorTtl = Number(env.TWO_FACTOR_CHALLENGE_TTL_SECONDS ?? 300);
  const twoFactorAttempts = Number(env.TWO_FACTOR_MAX_ATTEMPTS ?? 5);
  const recentAuthSeconds = Number(env.TWO_FACTOR_RECENT_AUTH_SECONDS ?? 600);
  if (
    !Number.isInteger(twoFactorTtl) ||
    twoFactorTtl < 60 ||
    twoFactorTtl > 900
  )
    throw new Error(
      'TWO_FACTOR_CHALLENGE_TTL_SECONDS must be between 60 and 900.',
    );
  if (
    !Number.isInteger(twoFactorAttempts) ||
    twoFactorAttempts < 3 ||
    twoFactorAttempts > 10
  )
    throw new Error('TWO_FACTOR_MAX_ATTEMPTS must be between 3 and 10.');
  if (
    !Number.isInteger(recentAuthSeconds) ||
    recentAuthSeconds < 60 ||
    recentAuthSeconds > 3600
  )
    throw new Error(
      'TWO_FACTOR_RECENT_AUTH_SECONDS must be between 60 and 3600.',
    );
  env.TWO_FACTOR_CHALLENGE_TTL_SECONDS = String(twoFactorTtl);
  env.TWO_FACTOR_MAX_ATTEMPTS = String(twoFactorAttempts);
  env.TWO_FACTOR_RECENT_AUTH_SECONDS = String(recentAuthSeconds);

  if (nodeEnv === 'production') {
    env.DATABASE_URL = requireValue(env.DATABASE_URL, 'DATABASE_URL');
    env.JWT_ACCESS_SECRET = requireValue(
      env.JWT_ACCESS_SECRET,
      'JWT_ACCESS_SECRET',
    );
    env.JWT_REFRESH_SECRET = requireValue(
      env.JWT_REFRESH_SECRET,
      'JWT_REFRESH_SECRET',
    );
    if (!input.TWO_FACTOR_ENCRYPTION_KEY)
      throw new Error('TWO_FACTOR_ENCRYPTION_KEY is required in production.');
    env.PLATFORM_SECRETS_MASTER_KEY = requireValue(
      env.PLATFORM_SECRETS_MASTER_KEY,
      'PLATFORM_SECRETS_MASTER_KEY',
    );
    env.EMAIL_DELIVERY_HASH_KEY = requireValue(
      env.EMAIL_DELIVERY_HASH_KEY,
      'EMAIL_DELIVERY_HASH_KEY',
    );
    if (
      env.EMAIL_DELIVERY_HASH_KEY.toLowerCase() ===
        DEVELOPMENT_EMAIL_DELIVERY_HASH_KEY ||
      /^([a-f0-9])\1{63}$/i.test(env.EMAIL_DELIVERY_HASH_KEY)
    )
      throw new Error(
        'EMAIL_DELIVERY_HASH_KEY must be a unique high-entropy production secret.',
      );
    env.FILE_SIGNING_SECRET = requireValue(
      env.FILE_SIGNING_SECRET,
      'FILE_SIGNING_SECRET',
    );
    if (env.FILE_SIGNING_SECRET.length < 32)
      throw new Error(
        'FILE_SIGNING_SECRET must contain at least 32 characters.',
      );
    if (env.JWT_ACCESS_SECRET.length < 32 || env.JWT_REFRESH_SECRET.length < 32)
      throw new Error(
        'Production JWT secrets must contain at least 32 characters.',
      );
  } else {
    env.DATABASE_URL ??= 'postgresql://postgres:1234@127.0.0.1:5433/smart_back';
    env.JWT_ACCESS_SECRET ??= 'development-access-secret-do-not-use';
    env.JWT_REFRESH_SECRET ??= 'development-refresh-secret-do-not-use';
    env.FILE_SIGNING_SECRET ??= 'development-file-signing-secret-do-not-use';
    env.EMAIL_DELIVERY_HASH_KEY ??= DEVELOPMENT_EMAIL_DELIVERY_HASH_KEY;
  }
  return env;
}
