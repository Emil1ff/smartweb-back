import { config as loadEnv } from 'dotenv';
import { resolve } from 'node:path';

loadEnv({
  path: resolve(__dirname, '../.env.test'),
  override: false,
  quiet: true,
});

const defaultTestDatabaseUrl =
  'postgresql://postgres:postgres@127.0.0.1:55433/smart_back_test';
const databaseUrl = process.env.TEST_DATABASE_URL ?? defaultTestDatabaseUrl;
const databaseName = decodeURIComponent(new URL(databaseUrl).pathname).replace(
  /^\//,
  '',
);

if (!databaseName.endsWith('_test'))
  throw new Error(
    `E2E tests refuse to use non-test database "${databaseName}". ` +
      'Set TEST_DATABASE_URL to a database whose name ends with _test.',
  );

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = databaseUrl;
process.env.REDIS_HOST = process.env.TEST_REDIS_HOST ?? '127.0.0.1';
process.env.REDIS_PORT = process.env.TEST_REDIS_PORT ?? '56379';
process.env.JWT_ACCESS_SECRET ??= 'test-access-secret-at-least-32-characters';
process.env.JWT_REFRESH_SECRET ??= 'test-refresh-secret-at-least-32-characters';
process.env.FILE_SIGNING_SECRET ??=
  'test-file-signing-secret-at-least-32-characters';
process.env.TWO_FACTOR_ENCRYPTION_KEY ??= '0'.repeat(64);
process.env.SMTP_ENABLED = 'false';
process.env.GOOGLE_OAUTH_ENABLED = 'false';
process.env.PLATFORM_ACCOUNT_SIMULATED_CHECKOUT_ENABLED = 'false';
process.env.FILE_STORAGE_ROOT ??= '.storage/test-files';
