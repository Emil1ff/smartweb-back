import 'dotenv/config';
import { spawnSync } from 'node:child_process';

const baseUrl = process.env.MVP_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api';
const databaseUrl = process.env.DATABASE_URL;
const retentionDatabaseUrl = process.env.RETENTION_AUDIT_DATABASE_URL;

function databaseName(value) {
  return value ? new URL(value).pathname.replace(/^\//, '').toLowerCase() : '';
}

if (!databaseName(databaseUrl).includes('mvp_audit'))
  throw new Error(
    'DATABASE_URL must point to an isolated database whose name includes "mvp_audit".',
  );
if (
  !databaseName(retentionDatabaseUrl).includes('audit') ||
  retentionDatabaseUrl === databaseUrl
)
  throw new Error(
    'RETENTION_AUDIT_DATABASE_URL must point to a second isolated audit database.',
  );
if (Number(process.env.FILE_APPLICATION_QUOTA_BYTES) !== 10 * 1024 * 1024)
  throw new Error(
    'FILE_APPLICATION_QUOTA_BYTES must be 10485760 for the deterministic quota audit.',
  );
if (process.env.PLATFORM_BASE_DOMAIN !== 'smartweb.test')
  throw new Error(
    'PLATFORM_BASE_DOMAIN must be smartweb.test for the hosted runtime audit.',
  );

const socketUrl = baseUrl.replace(/\/api\/?$/, '');
const sharedEnvironment = {
  ...process.env,
  AUTH_AUDIT_BASE_URL: baseUrl,
  SYSTEM_AUDIT_BASE_URL: baseUrl,
  LIVE_AUDIT_API_URL: baseUrl,
  LIVE_AUDIT_SOCKET_URL: socketUrl,
  NOTIFICATION_AUDIT_API_URL: baseUrl,
  NOTIFICATION_AUDIT_SOCKET_URL: socketUrl,
  BUILDER_AUDIT_BASE_URL: baseUrl,
  COMPONENT_AUDIT_BASE_URL: baseUrl,
  PREVIEW_AUDIT_BASE_URL: baseUrl,
  APPLICATION_ACCESS_AUDIT_BASE_URL: baseUrl,
  PANEL_AUDIENCE_AUDIT_BASE_URL: baseUrl,
  RECORD_AUDIT_BASE_URL: baseUrl,
  UI_RUNTIME_AUDIT_BASE_URL: baseUrl,
  ACCESS_MODE_AUDIT_BASE_URL: baseUrl,
  PUBLIC_REGISTRATION_AUDIT_BASE_URL: baseUrl,
  APPLICATION_SYSTEM_AUDIT_BASE_URL: baseUrl,
  APPLICATION_CATALOG_AUDIT_BASE_URL: baseUrl,
  CAPABILITY_AUDIT_BASE_URL: baseUrl,
  PLATFORM_DASHBOARD_AUDIT_BASE_URL: baseUrl,
  SCHEMA_IMPACT_AUDIT_BASE_URL: baseUrl,
  FILE_AUDIT_BASE_URL: baseUrl,
  WORKSPACE_AUDIT_BASE_URL: baseUrl,
  WORKSPACE_TOPOLOGY_AUDIT_BASE_URL: baseUrl,
  HOSTED_RUNTIME_AUDIT_BASE_URL: baseUrl,
  LANDING_AUDIT_BASE_URL: baseUrl,
  APPOINTMENT_AUDIT_BASE_URL: baseUrl,
  SMARTCARE_AUDIT_BASE_URL: baseUrl,
  PRODUCTION_FOUNDATION_AUDIT_BASE_URL: baseUrl,
  COMMERCIAL_AUDIT_BASE_URL: baseUrl,
  OPENAPI_AUDIT_BASE_URL: socketUrl,
};

const phases = [
  'test:auth:api',
  'audit:system',
  'audit:live',
  'audit:notifications',
  'audit:builder',
  'audit:components',
  'audit:preview',
  'audit:application-access',
  'audit:panel-audience',
  'audit:records',
  'audit:ui-runtime',
  'audit:access-mode',
  'audit:public-registration',
  'audit:application-system',
  'audit:application-catalog',
  'audit:capabilities',
  'audit:platform-dashboard',
  'audit:schema-impact',
  'audit:files',
  'audit:workspace-lifecycle',
  'audit:workspace-topology',
  'audit:hosted-runtime',
  'audit:landing',
  'audit:appointments',
  'audit:smartcare',
  'audit:production-foundation',
  'audit:commercial-core',
  'audit:openapi',
];

const isWindows = process.platform === 'win32';
const npm = isWindows ? (process.env.ComSpec ?? 'cmd.exe') : 'npm';
const startedAt = Date.now();
for (const [index, phase] of phases.entries()) {
  console.log(`\n=== [${index + 1}/${phases.length}] ${phase} ===`);
  const args = isWindows
    ? ['/d', '/s', '/c', `npm.cmd run ${phase}`]
    : ['run', phase];
  const result = spawnSync(npm, args, {
    cwd: process.cwd(),
    env: sharedEnvironment,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    console.error(`\nBackend MVP audit stopped at ${phase}.`);
    process.exit(result.status ?? 1);
  }
}

console.log(
  `\nBackend MVP audit passed (${phases.length}/${phases.length} suites, ${Math.round((Date.now() - startedAt) / 1000)}s).`,
);
