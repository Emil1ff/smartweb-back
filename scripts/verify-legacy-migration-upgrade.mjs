import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import pg from 'pg';

const { Client } = pg;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadEnv({ path: path.join(root, '.env.test'), override: false, quiet: true });

const defaultTestDatabaseUrl =
  'postgresql://postgres:postgres@127.0.0.1:55433/smart_back_test';
const testDatabaseUrl = process.env.TEST_DATABASE_URL ?? defaultTestDatabaseUrl;
const baseDatabaseName = requireTestDatabase(
  testDatabaseUrl,
  'TEST_DATABASE_URL',
);
const cutpoint = '20261018130000_platform_billing_accounts';
const migrationsSource = path.join(root, 'prisma', 'migrations');
const migrationNames = readdirSync(migrationsSource, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && /^\d+_/.test(entry.name))
  .map((entry) => entry.name)
  .sort();
const preCutpointMigrations = migrationNames.filter((name) => name < cutpoint);
const upgradeMigrations = migrationNames.filter((name) => name >= cutpoint);

assert.ok(
  migrationNames.includes(cutpoint),
  `Migration cutpoint ${cutpoint} does not exist.`,
);
assert.ok(
  preCutpointMigrations.length > 0,
  'No pre-cutpoint migrations found.',
);
assert.ok(upgradeMigrations.length > 0, 'No upgrade migrations found.');
assert.equal(
  preCutpointMigrations.at(-1),
  '20260808184500_platform_marketing_page',
  'The legacy cutpoint changed; review and update this upgrade fixture explicitly.',
);

const databaseStem = baseDatabaseName
  .replace(/_test$/i, '')
  .replace(/[^a-zA-Z0-9_]/g, '_')
  .slice(0, 28);
const disposableDatabaseName = `${databaseStem || 'smart_back'}_upgrade_${process.pid}_${randomUUID()
  .replaceAll('-', '')
  .slice(0, 8)}_test`;
assert.notEqual(disposableDatabaseName, baseDatabaseName);
requireTestDatabase(
  withDatabase(testDatabaseUrl, disposableDatabaseName),
  'upgrade URL',
);

const maintenanceUrl = withDatabase(testDatabaseUrl, 'postgres');
const disposableDatabaseUrl = withDatabase(
  testDatabaseUrl,
  disposableDatabaseName,
);
mkdirSync(path.join(root, '.tmp'), { recursive: true });
const scratchRoot = mkdtempSync(
  path.join(root, '.tmp', 'smartweb-migration-upgrade-'),
);
const scratchPrisma = path.join(scratchRoot, 'prisma');
const scratchMigrations = path.join(scratchPrisma, 'migrations');
const prismaCli = path.join(
  root,
  'node_modules',
  'prisma',
  'build',
  'index.js',
);
const maintenanceClient = new Client({ connectionString: maintenanceUrl });
let databaseCreated = false;

try {
  prepareScratchPrisma();
  await maintenanceClient.connect();
  await maintenanceClient.query(
    `CREATE DATABASE ${quoteIdentifier(disposableDatabaseName)} TEMPLATE template0`,
  );
  databaseCreated = true;

  copyMigrations(preCutpointMigrations);
  runMigrateDeploy(disposableDatabaseUrl);

  const fixture = await insertLegacyFixture(disposableDatabaseUrl);

  copyMigrations(upgradeMigrations);
  runMigrateDeploy(disposableDatabaseUrl);
  await assertUpgradeInvariants(disposableDatabaseUrl, fixture);

  console.log(
    `Legacy migration upgrade gate passed: ${preCutpointMigrations.length} legacy + ` +
      `${upgradeMigrations.length} upgrade migrations, 2 users, 1 owner-bound workspace, ` +
      '1 subscription/payment ledger, 2 immutable releases, and legacy lifecycle backfills.',
  );
} finally {
  try {
    if (databaseCreated) {
      await maintenanceClient.query(
        `DROP DATABASE ${quoteIdentifier(disposableDatabaseName)} WITH (FORCE)`,
      );
    }
  } finally {
    await maintenanceClient.end().catch(() => undefined);
    rmSync(scratchRoot, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 200,
    });
  }
}

function prepareScratchPrisma() {
  mkdirSync(scratchMigrations, { recursive: true });
  cpSync(
    path.join(root, 'prisma', 'schema.prisma'),
    path.join(scratchPrisma, 'schema.prisma'),
  );
  cpSync(
    path.join(migrationsSource, 'migration_lock.toml'),
    path.join(scratchMigrations, 'migration_lock.toml'),
  );
  writeFileSync(
    path.join(scratchRoot, 'prisma.config.ts'),
    [
      "import { defineConfig } from 'prisma/config';",
      '',
      'export default defineConfig({',
      "  schema: 'prisma/schema.prisma',",
      "  migrations: { path: 'prisma/migrations' },",
      '  datasource: { url: process.env.DATABASE_URL },',
      '});',
      '',
    ].join('\n'),
  );
}

function copyMigrations(names) {
  for (const name of names) {
    cpSync(
      path.join(migrationsSource, name),
      path.join(scratchMigrations, name),
      { recursive: true },
    );
  }
}

function runMigrateDeploy(databaseUrl) {
  const result = spawnSync(
    process.execPath,
    [
      prismaCli,
      'migrate',
      'deploy',
      '--config',
      path.join(scratchRoot, 'prisma.config.ts'),
    ],
    {
      // Keeping the child cwd outside scratch avoids a Windows directory handle
      // surviving long enough to make deterministic cleanup fail with EPERM.
      cwd: root,
      env: {
        ...process.env,
        NODE_ENV: 'test',
        DATABASE_URL: databaseUrl,
      },
      stdio: 'inherit',
    },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `Prisma migrate deploy exited with status ${result.status}.`,
    );
  }
}

async function insertLegacyFixture(databaseUrl) {
  const client = new Client({ connectionString: databaseUrl });
  const ids = {
    creatorUserId: randomUUID(),
    creatorSecurityStamp: randomUUID(),
    ownerUserId: randomUUID(),
    ownerSecurityStamp: randomUUID(),
    workspaceId: randomUUID(),
    membershipId: randomUUID(),
    planId: randomUUID(),
    providerId: randomUUID(),
    subscriptionId: randomUUID(),
    paymentId: randomUUID(),
    applicationId: randomUUID(),
    deletedApplicationId: randomUUID(),
    suspendedApplicationId: randomUUID(),
    deletedPlatformDomainId: randomUUID(),
    deletedCustomDomainId: randomUUID(),
    applicationDeletedAuditId: randomUUID(),
    capabilityId: randomUUID(),
    historicalReleaseId: randomUUID(),
    currentReleaseId: randomUUID(),
  };
  const capabilityConfig = {
    timezone: 'Asia/Baku',
    slotMinutes: 30,
    cancellationWindowHours: 12,
  };
  const snapshot = {
    formatVersion: 1,
    title: 'Legacy service-booking release',
    pages: [{ key: 'appointments', title: 'Appointments' }],
    models: [{ id: 'legacy-customer', key: 'customers', fields: [] }],
    relations: [
      { id: 'legacy-relation', source: 'customers', target: 'bookings' },
    ],
    capabilities: [
      {
        id: ids.capabilityId,
        capabilityKey: 'scheduling.appointments',
        manifestVersion: 1,
        panelBindings: [],
        roleBindings: [],
      },
    ],
  };

  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO "User" (
         "id", "username", "email", "securityStamp", "updatedAt"
       ) VALUES
         ($1, 'legacy-creator', 'legacy-creator@migration.test', $2, CURRENT_TIMESTAMP),
         ($3, 'legacy-owner', 'legacy-owner@migration.test', $4, CURRENT_TIMESTAMP)`,
      [
        ids.creatorUserId,
        ids.creatorSecurityStamp,
        ids.ownerUserId,
        ids.ownerSecurityStamp,
      ],
    );
    await client.query(
      `INSERT INTO "Workspace" (
         "id", "name", "slug", "type", "createdBy", "personalOwnerId", "updatedAt"
       ) VALUES ($1, 'Legacy Care Workspace', 'legacy-care-workspace', 'PERSONAL', $2, NULL, CURRENT_TIMESTAMP)`,
      [ids.workspaceId, ids.creatorUserId],
    );
    await client.query(
      `INSERT INTO "WorkspaceMembership" (
         "id", "workspaceId", "userId", "role", "isActive", "updatedAt"
       ) VALUES ($1, $2, $3, 'OWNER', true, CURRENT_TIMESTAMP)`,
      [ids.membershipId, ids.workspaceId, ids.ownerUserId],
    );
    await client.query(
      `INSERT INTO "BillingPlan" (
         "id", "code", "name", "amountMinor", "status", "isPublic", "isSystem",
         "entitlements", "updatedAt"
       ) VALUES ($1, 'LEGACY_PRO', 'Legacy Pro', 4900, 'ACTIVE', true, false, $2::jsonb, CURRENT_TIMESTAMP)`,
      [ids.planId, JSON.stringify({ workspaces: 5, teamMembers: 25 })],
    );
    await client.query(
      `INSERT INTO "PlatformPaymentProvider" (
         "id", "key", "displayName", "mode", "status", "updatedAt"
       ) VALUES ($1, 'legacy-test-provider', 'Legacy Test Provider', 'TEST', 'ACTIVE', CURRENT_TIMESTAMP)`,
      [ids.providerId],
    );
    await client.query(
      `INSERT INTO "PlatformAccountSubscription" (
         "id", "userId", "planId", "status", "currentPeriodStart", "updatedAt"
       ) VALUES ($1, $2, $3, 'ACTIVE', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [ids.subscriptionId, ids.ownerUserId, ids.planId],
    );
    await client.query(
      `INSERT INTO "PlatformAccountPayment" (
         "id", "userId", "subscriptionId", "planId", "providerId", "idempotencyKey",
         "status", "amountMinor", "currency", "simulated", "succeededAt", "updatedAt"
       ) VALUES (
         $1, $2, $3, $4, $5, 'legacy-upgrade-payment',
         'SUCCEEDED', 4900, 'AZN', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
       )`,
      [
        ids.paymentId,
        ids.ownerUserId,
        ids.subscriptionId,
        ids.planId,
        ids.providerId,
      ],
    );
    await client.query(
      `INSERT INTO "Application" (
         "id", "workspaceId", "name", "slug", "status", "publishedVersion",
         "isCanonical", "createdBy", "updatedAt", "deletedAt"
       ) VALUES
         ($1, $2, 'Legacy Care App', 'legacy-care-app', 'ACTIVE', 2, true, $3, CURRENT_TIMESTAMP, NULL),
         ($4, $2, 'Legacy Deleted App', 'legacy-deleted-app', 'ARCHIVED', 0, false, $3, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
         ($5, $2, 'Legacy Suspended App', 'legacy-suspended-app', 'SUSPENDED', 0, false, $3, CURRENT_TIMESTAMP, NULL)`,
      [
        ids.applicationId,
        ids.workspaceId,
        ids.ownerUserId,
        ids.deletedApplicationId,
        ids.suspendedApplicationId,
      ],
    );
    await client.query(
      `INSERT INTO "AuditLog" (
         "id", "userId", "workspaceId", "applicationId", "action", "resource",
         "resourceId", "status", "createdAt"
       ) VALUES (
         $1, $2, $3, $4, 'APPLICATION_DELETED', 'Application', $5, 'SUCCESS', CURRENT_TIMESTAMP
       )`,
      [
        ids.applicationDeletedAuditId,
        ids.ownerUserId,
        ids.workspaceId,
        ids.deletedApplicationId,
        ids.deletedApplicationId,
      ],
    );
    await client.query(
      `INSERT INTO "DomainMapping" (
         "id", "applicationId", "hostname", "type", "status", "isPrimary",
         "redirectToPrimary", "failureReasonCode", "version", "createdBy", "updatedAt"
       ) VALUES
         ($1, $2, 'legacy-deleted-app.platform.test', 'PLATFORM', 'SUSPENDED', true, false, NULL, 7, $3, CURRENT_TIMESTAMP),
         ($4, $2, 'legacy-deleted-custom.example.test', 'CUSTOM', 'SUSPENDED', false, false, 'LEGACY_MANUAL_HOLD', 11, $3, CURRENT_TIMESTAMP)`,
      [
        ids.deletedPlatformDomainId,
        ids.deletedApplicationId,
        ids.ownerUserId,
        ids.deletedCustomDomainId,
      ],
    );
    await client.query(
      `INSERT INTO "ApplicationCapability" (
         "id", "applicationId", "capabilityKey", "status", "config", "installedBy",
         "updatedBy", "updatedAt", "activatedAt"
       ) VALUES (
         $1, $2, 'scheduling.appointments', 'ACTIVE', $3::jsonb, $4, $4,
         CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
       )`,
      [
        ids.capabilityId,
        ids.applicationId,
        JSON.stringify(capabilityConfig),
        ids.ownerUserId,
      ],
    );
    await client.query(
      `INSERT INTO "PublishedVersion" (
         "id", "applicationId", "version", "draftRevision", "snapshot", "publishedBy"
       ) VALUES
         ($1, $2, 1, 7, $3::jsonb, $4),
         ($5, $2, 2, 8, $3::jsonb, $4)`,
      [
        ids.historicalReleaseId,
        ids.applicationId,
        JSON.stringify(snapshot),
        ids.ownerUserId,
        ids.currentReleaseId,
      ],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }

  return { ...ids, capabilityConfig, snapshot };
}

async function assertUpgradeInvariants(databaseUrl, fixture) {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const accounts = await client.query(
      `SELECT "id", "key", "ownerUserId"
       FROM "PlatformBillingAccount"
       ORDER BY "ownerUserId"`,
    );
    assert.equal(
      accounts.rowCount,
      2,
      'Every legacy user must receive one account.',
    );
    const ownerAccount = accounts.rows.find(
      (row) => row.ownerUserId === fixture.ownerUserId,
    );
    assert.ok(ownerAccount, 'Owner billing account was not backfilled.');
    assert.equal(ownerAccount.key, `personal:${fixture.ownerUserId}`);

    const workspace = await client.query(
      `SELECT "billingAccountId" FROM "Workspace" WHERE "id" = $1`,
      [fixture.workspaceId],
    );
    assert.equal(workspace.rows[0].billingAccountId, ownerAccount.id);
    const creatorAccount = accounts.rows.find(
      (row) => row.ownerUserId === fixture.creatorUserId,
    );
    assert.notEqual(workspace.rows[0].billingAccountId, creatorAccount.id);

    const subscription = await client.query(
      `SELECT "billingAccountId" FROM "PlatformAccountSubscription" WHERE "id" = $1`,
      [fixture.subscriptionId],
    );
    assert.equal(subscription.rows[0].billingAccountId, ownerAccount.id);
    const payment = await client.query(
      `SELECT "billingAccountId", "initiatedByUserId", "subscriptionId"
       FROM "PlatformAccountPayment" WHERE "id" = $1`,
      [fixture.paymentId],
    );
    assert.deepEqual(payment.rows[0], {
      billingAccountId: ownerAccount.id,
      initiatedByUserId: fixture.ownerUserId,
      subscriptionId: fixture.subscriptionId,
    });

    const removedLegacyColumns = await client.query(
      `SELECT "table_name", "column_name"
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND ("table_name", "column_name") IN (
           ('PlatformAccountSubscription', 'userId'),
           ('PlatformAccountPayment', 'userId')
         )`,
    );
    assert.equal(removedLegacyColumns.rowCount, 0);

    const deletedApplication = await client.query(
      `SELECT "status", "deletedBy", "statusBeforeDeletion", "suspensionSource"
       FROM "Application"
       WHERE "id" = $1`,
      [fixture.deletedApplicationId],
    );
    assert.deepEqual(deletedApplication.rows[0], {
      status: 'ARCHIVED',
      deletedBy: fixture.ownerUserId,
      statusBeforeDeletion: 'ARCHIVED',
      suspensionSource: null,
    });

    const suspendedApplication = await client.query(
      `SELECT "status", "suspendedAt", "suspendedBy", "suspensionSource",
              "suspensionReasonCode", "statusBeforeSuspension"
       FROM "Application"
       WHERE "id" = $1`,
      [fixture.suspendedApplicationId],
    );
    assert.equal(suspendedApplication.rows[0].status, 'SUSPENDED');
    assert.ok(suspendedApplication.rows[0].suspendedAt instanceof Date);
    assert.equal(suspendedApplication.rows[0].suspendedBy, null);
    assert.equal(
      suspendedApplication.rows[0].suspensionSource,
      'LEGACY_UNKNOWN',
    );
    assert.equal(
      suspendedApplication.rows[0].suspensionReasonCode,
      'LEGACY_SUSPENSION',
    );
    assert.equal(
      suspendedApplication.rows[0].statusBeforeSuspension,
      'DRAFT_ONLY',
    );

    const legacyDomains = await client.query(
      `SELECT "id", "status", "suspendedAt", "suspensionSource",
              "suspensionReasonCode", "statusBeforeSuspension", "version"
       FROM "DomainMapping"
       WHERE "id" = ANY($1::uuid[])
       ORDER BY "id"`,
      [[fixture.deletedPlatformDomainId, fixture.deletedCustomDomainId]],
    );
    const platformDomain = legacyDomains.rows.find(
      (row) => row.id === fixture.deletedPlatformDomainId,
    );
    assert.deepEqual(platformDomain, {
      id: fixture.deletedPlatformDomainId,
      status: 'ACTIVE',
      suspendedAt: null,
      suspensionSource: null,
      suspensionReasonCode: null,
      statusBeforeSuspension: null,
      version: 8,
    });
    const customDomain = legacyDomains.rows.find(
      (row) => row.id === fixture.deletedCustomDomainId,
    );
    assert.equal(customDomain.status, 'SUSPENDED');
    assert.ok(customDomain.suspendedAt instanceof Date);
    assert.equal(customDomain.suspensionSource, 'LEGACY_UNKNOWN');
    assert.equal(customDomain.suspensionReasonCode, 'LEGACY_SUSPENSION');
    assert.equal(customDomain.statusBeforeSuspension, 'PENDING_VERIFICATION');
    assert.equal(customDomain.version, 11);

    await assertCheckViolation(
      client,
      `UPDATE "Application"
       SET "status" = 'SUSPENDED'::"ApplicationStatus"
       WHERE "id" = $1`,
      [fixture.applicationId],
      'Application suspension metadata check must reject an unproven hold.',
    );
    await assertCheckViolation(
      client,
      `UPDATE "DomainMapping"
       SET "status" = 'ACTIVE'::"DomainMappingStatus"
       WHERE "id" = $1`,
      [fixture.deletedCustomDomainId],
      'Domain suspension metadata check must reject stale hold metadata.',
    );

    const releases = await client.query(
      `SELECT "id", "version", "releaseFormatVersion", "snapshot", "uiSnapshot",
              "schemaSnapshot", "capabilityManifest"
       FROM "PublishedVersion"
       WHERE "applicationId" = $1
       ORDER BY "version"`,
      [fixture.applicationId],
    );
    assert.equal(releases.rowCount, 2);
    const expectedUiContent = { ...fixture.snapshot };
    delete expectedUiContent.models;
    delete expectedUiContent.relations;
    delete expectedUiContent.capabilities;
    for (const release of releases.rows) {
      assert.equal(release.releaseFormatVersion, 1);
      assert.deepEqual(release.snapshot, fixture.snapshot);
      assert.deepEqual(release.uiSnapshot, {
        formatVersion: 1,
        content: expectedUiContent,
      });
      assert.deepEqual(release.schemaSnapshot, {
        formatVersion: 1,
        models: fixture.snapshot.models,
        relations: fixture.snapshot.relations,
      });
      assert.equal(release.capabilityManifest.formatVersion, 1);
      assert.equal(release.capabilityManifest.capabilities.length, 1);
    }
    assert.deepEqual(
      releases.rows[0].capabilityManifest.capabilities[0].config,
      {},
      'Historical release must not inherit mutable provider config.',
    );
    assert.deepEqual(
      releases.rows[1].capabilityManifest.capabilities[0].config,
      fixture.capabilityConfig,
      'Only the active published release should capture provider config at cutover.',
    );

    let immutableUpdateRejected = false;
    try {
      await client.query(
        `UPDATE "PublishedVersion" SET "draftRevision" = 99 WHERE "id" = $1`,
        [fixture.currentReleaseId],
      );
    } catch (error) {
      immutableUpdateRejected = error?.code === '55000';
    }
    assert.equal(
      immutableUpdateRejected,
      true,
      'PublishedVersion UPDATE must be rejected by the immutable release trigger.',
    );

    let immutableDeleteRejected = false;
    try {
      await client.query(`DELETE FROM "PublishedVersion" WHERE "id" = $1`, [
        fixture.historicalReleaseId,
      ]);
    } catch (error) {
      immutableDeleteRejected = error?.code === '55000';
    }
    assert.equal(
      immutableDeleteRejected,
      true,
      'PublishedVersion direct DELETE must be rejected while its application exists.',
    );
    const unchangedReleaseCount = await client.query(
      `SELECT COUNT(*)::integer AS "count"
       FROM "PublishedVersion" WHERE "applicationId" = $1`,
      [fixture.applicationId],
    );
    assert.equal(unchangedReleaseCount.rows[0].count, 2);

    const migrationState = await client.query(
      `SELECT "migration_name", "finished_at", "rolled_back_at"
       FROM "_prisma_migrations"
       ORDER BY "migration_name"`,
    );
    assert.equal(migrationState.rowCount, migrationNames.length);
    assert.ok(
      migrationState.rows.every(
        (row) => row.finished_at !== null && row.rolled_back_at === null,
      ),
      'Every migration must finish without rollback.',
    );
    assert.equal(
      migrationState.rows.at(-1).migration_name,
      migrationNames.at(-1),
    );
  } finally {
    await client.end();
  }
}

async function assertCheckViolation(client, sql, values, message) {
  let rejected = false;
  try {
    await client.query(sql, values);
  } catch (error) {
    rejected = error?.code === '23514';
  }
  assert.equal(rejected, true, message);
}

function withDatabase(connectionString, databaseName) {
  const url = new URL(connectionString);
  url.pathname = `/${encodeURIComponent(databaseName)}`;
  url.searchParams.delete('schema');
  return url.toString();
}

function requireTestDatabase(connectionString, label) {
  const url = new URL(connectionString);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error(`${label} must use a PostgreSQL URL.`);
  }
  const databaseName = decodeURIComponent(url.pathname).replace(/^\//, '');
  if (!databaseName.endsWith('_test')) {
    throw new Error(
      `Refusing database "${databaseName}". ${label} must end with _test.`,
    );
  }
  return databaseName;
}

function quoteIdentifier(identifier) {
  assert.match(identifier, /^[a-zA-Z0-9_]+$/);
  assert.ok(identifier.endsWith('_test'));
  return `"${identifier}"`;
}
