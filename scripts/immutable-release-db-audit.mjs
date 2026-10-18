import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { Client } from 'pg';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadEnv({ path: path.join(root, '.env.test'), override: false, quiet: true });

const databaseUrl =
  process.env.TEST_DATABASE_URL ??
  'postgresql://postgres:postgres@127.0.0.1:55433/smart_back_test';
const databaseName = decodeURIComponent(new URL(databaseUrl).pathname).replace(
  /^\//,
  '',
);

if (!databaseName.endsWith('_test')) {
  throw new Error(
    `Refusing to audit non-test database "${databaseName}". ` +
      'TEST_DATABASE_URL must end with _test.',
  );
}

const client = new Client({ connectionString: databaseUrl });
const runId = randomUUID();
const ids = {
  user: randomUUID(),
  account: randomUUID(),
  workspace: randomUUID(),
  application: randomUUID(),
  release: randomUUID(),
};
const draftSlug = `draft-${runId}`;
const publishedSlug = `published-${runId}`;

function assert(condition, message) {
  if (!condition) throw new Error(message);
  console.log(`PASS ${message}`);
}

try {
  await client.connect();
  await client.query('BEGIN');
  await client.query(
    `INSERT INTO "User"
       ("id", "username", "email", "securityStamp", "updatedAt")
     VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)`,
    [
      ids.user,
      `release_${runId}`,
      `release.${runId}@example.test`,
      randomUUID(),
    ],
  );
  await client.query(
    `INSERT INTO "PlatformBillingAccount"
       ("id", "key", "type", "name", "ownerUserId", "updatedAt")
     VALUES ($1, $2, 'PERSONAL', $3, $4, CURRENT_TIMESTAMP)`,
    [ids.account, `personal:${ids.user}`, `Release audit ${runId}`, ids.user],
  );
  await client.query(
    `INSERT INTO "Workspace"
       ("id", "billingAccountId", "name", "slug", "type", "createdBy", "updatedAt")
     VALUES ($1, $2, $3, $4, 'PERSONAL', $5, CURRENT_TIMESTAMP)`,
    [
      ids.workspace,
      ids.account,
      `Release audit ${runId}`,
      `workspace-${runId}`,
      ids.user,
    ],
  );
  await client.query(
    `INSERT INTO "Application"
       ("id", "workspaceId", "name", "slug", "status", "publishedVersion", "createdBy", "updatedAt")
     VALUES ($1, $2, $3, $4, 'ACTIVE', 1, $5, CURRENT_TIMESTAMP)`,
    [
      ids.application,
      ids.workspace,
      `Release audit ${runId}`,
      draftSlug,
      ids.user,
    ],
  );
  await client.query(
    `INSERT INTO "PublishedVersion"
       ("id", "applicationId", "version", "draftRevision", "snapshot",
        "uiSnapshot", "schemaSnapshot", "capabilityManifest", "publishedBy")
     VALUES ($1, $2, 1, 1, '{}'::jsonb,
             $3::jsonb,
             '{"formatVersion":1,"models":[],"relations":[]}'::jsonb,
             '{"formatVersion":1,"capabilities":[]}'::jsonb, $4)`,
    [
      ids.release,
      ids.application,
      JSON.stringify({
        formatVersion: 1,
        content: {
          id: ids.application,
          name: `Published release ${runId}`,
          slug: publishedSlug,
          defaultLanguage: 'az',
          theme: {},
          panels: [],
          pages: [],
        },
      }),
      ids.user,
    ],
  );

  const publishedRoute = await client.query(
    `SELECT application."id"
     FROM "PublishedVersion" release
     INNER JOIN "Application" application
       ON application."id" = release."applicationId"
      AND application."publishedVersion" = release."version"
     INNER JOIN "Workspace" workspace
       ON workspace."id" = application."workspaceId"
     WHERE release."uiSnapshot" #>> '{content,slug}' = $1
       AND application."status" = 'ACTIVE'::"ApplicationStatus"
       AND application."deletedAt" IS NULL
       AND workspace."deletedAt" IS NULL`,
    [publishedSlug],
  );
  const draftRoute = await client.query(
    `SELECT 1
     FROM "PublishedVersion" release
     INNER JOIN "Application" application
       ON application."id" = release."applicationId"
      AND application."publishedVersion" = release."version"
     WHERE release."uiSnapshot" #>> '{content,slug}' = $1`,
    [draftSlug],
  );
  assert(
    publishedRoute.rowCount === 1 &&
      publishedRoute.rows[0].id === ids.application,
    'published release slug resolves the active application',
  );
  assert(
    draftRoute.rowCount === 0,
    'live draft slug stays hidden until it is published',
  );

  await client.query('SAVEPOINT direct_release_delete');
  let directDeleteError;
  try {
    await client.query('DELETE FROM "PublishedVersion" WHERE "id" = $1', [
      ids.release,
    ]);
  } catch (error) {
    directDeleteError = error;
  }
  await client.query('ROLLBACK TO SAVEPOINT direct_release_delete');
  assert(
    directDeleteError?.code === '55000',
    'direct immutable release delete is rejected',
  );
  const afterDirectDelete = await client.query(
    'SELECT COUNT(*)::int AS count FROM "PublishedVersion" WHERE "id" = $1',
    [ids.release],
  );
  assert(
    afterDirectDelete.rows[0].count === 1,
    'rejected direct delete leaves the release intact',
  );

  await client.query('DELETE FROM "Application" WHERE "id" = $1', [
    ids.application,
  ]);
  const afterParentDelete = await client.query(
    'SELECT COUNT(*)::int AS count FROM "PublishedVersion" WHERE "id" = $1',
    [ids.release],
  );
  assert(
    afterParentDelete.rows[0].count === 0,
    'parent application delete still cascades release history',
  );
} finally {
  await client.query('ROLLBACK').catch(() => undefined);
  await client.end().catch(() => undefined);
}
