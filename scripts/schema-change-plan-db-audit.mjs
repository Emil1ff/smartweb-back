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
if (!databaseName.endsWith('_test'))
  throw new Error(
    `Refusing to audit non-test database "${databaseName}". ` +
      'TEST_DATABASE_URL must end with _test.',
  );

const client = new Client({ connectionString: databaseUrl });
const id = Object.fromEntries(
  [
    'user',
    'account',
    'accountB',
    'workspace',
    'workspaceB',
    'appA',
    'appB',
    'draftA',
    'draftB',
    'model1',
    'model2',
    'modelB',
    'field1',
    'field2',
    'fieldB',
    'releaseA',
    'releaseB',
    'plan1',
    'plan2',
    'planB',
  ].map((key) => [key, randomUUID()]),
);
const runId = randomUUID();
const source = {
  required: false,
  unique: false,
  indexed: false,
  searchable: false,
  sortable: false,
  defaultValue: null,
  validation: null,
};
const target = { ...source, required: true };

function pass(message) {
  console.log(`PASS ${message}`);
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
  pass(message);
}

async function mustReject(message, query, values, expectedCode = '23514') {
  await client.query('SAVEPOINT schema_change_expected_failure');
  let error;
  try {
    await client.query(query, values);
  } catch (caught) {
    error = caught;
  }
  await client.query('ROLLBACK TO SAVEPOINT schema_change_expected_failure');
  await client.query('RELEASE SAVEPOINT schema_change_expected_failure');
  if (!error) throw new Error(`${message}: database accepted an invalid write`);
  if (error.code !== expectedCode)
    throw new Error(
      `${message}: expected SQLSTATE ${expectedCode}, received ${error.code}`,
    );
  pass(message);
}

const insertPlanSql = `
  INSERT INTO "SchemaChangePlan" (
    "id", "applicationId", "modelId", "fieldId", "status",
    "sourcePublishedVersion", "sourceDraftRevision", "sourceModelVersion",
    "sourceFieldVersion", "sourceConstraints", "targetConstraints", "backfill",
    "createdBy", "updatedBy", "updatedAt"
  ) VALUES (
    $1, $2, $3, $4, 'PROPOSED', 1, 1, 1, 1,
    $5::jsonb, $6::jsonb, '{}'::jsonb, $7, $7, CURRENT_TIMESTAMP
  )`;

try {
  await client.connect();
  await client.query('BEGIN');
  const objects = await client.query(
    `SELECT
       EXISTS (
         SELECT 1 FROM pg_trigger
         WHERE tgname = 'SchemaChangePlan_guard_update' AND NOT tgisinternal
       ) AS trigger_exists,
       EXISTS (
         SELECT 1 FROM pg_trigger
         WHERE tgname = 'SchemaChangePlan_guard_insert' AND NOT tgisinternal
       ) AS insert_trigger_exists,
       EXISTS (
         SELECT 1 FROM pg_trigger
         WHERE tgname = 'SchemaChangePlan_immutable_delete' AND NOT tgisinternal
       ) AS delete_trigger_exists,
       EXISTS (
         SELECT 1 FROM pg_indexes
         WHERE indexname = 'SchemaChangePlan_one_nonterminal_per_model'
           AND indexdef LIKE '%FAILED%'
       ) AS partial_index_exists,
       (SELECT count(*)::int FROM pg_constraint
        WHERE conname IN (
          'SchemaChangePlan_applicationId_modelId_fkey',
          'SchemaChangePlan_modelId_fieldId_fkey',
          'SchemaChangePlan_applicationId_activatedVersionId_fkey'
        )) AS tenant_fk_count`,
  );
  assert(
    objects.rows[0].trigger_exists,
    'plan transition trigger is installed',
  );
  assert(
    objects.rows[0].insert_trigger_exists,
    'plan canonical-insert trigger is installed',
  );
  assert(
    objects.rows[0].delete_trigger_exists,
    'plan immutable-delete trigger is installed',
  );
  assert(
    objects.rows[0].partial_index_exists,
    'partial unresolved-plan index includes FAILED',
  );
  assert(
    objects.rows[0].tenant_fk_count === 3,
    'all tenant-safe composite plan foreign keys are installed',
  );
  await client.query(
    `INSERT INTO "User" ("id", "username", "email", "securityStamp", "updatedAt")
     VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)`,
    [id.user, `schema_${runId}`, `schema.${runId}@example.test`, randomUUID()],
  );
  await client.query(
    `INSERT INTO "PlatformBillingAccount"
       ("id", "key", "type", "name", "ownerUserId", "updatedAt")
     VALUES ($1, $2, 'PERSONAL', $3, $5, CURRENT_TIMESTAMP),
            ($4, $6, 'ORGANIZATION', $7, $5, CURRENT_TIMESTAMP)`,
    [
      id.account,
      `personal:${id.user}`,
      `Schema audit ${runId}`,
      id.accountB,
      id.user,
      `organization:${runId}`,
      `Schema audit organization ${runId}`,
    ],
  );
  await client.query(
    `INSERT INTO "Workspace"
       ("id", "billingAccountId", "name", "slug", "type", "createdBy", "updatedAt")
     VALUES ($1, $2, $3, $4, 'PERSONAL', $7, CURRENT_TIMESTAMP),
            ($5, $6, $8, $9, 'COMPANY', $7, CURRENT_TIMESTAMP)`,
    [
      id.workspace,
      id.account,
      `Schema audit ${runId}`,
      `schema-${runId}`,
      id.workspaceB,
      id.accountB,
      id.user,
      `Schema audit company ${runId}`,
      `schema-company-${runId}`,
    ],
  );
  for (const [applicationId, workspaceId, suffix] of [
    [id.appA, id.workspace, 'a'],
    [id.appB, id.workspaceB, 'b'],
  ])
    await client.query(
      `INSERT INTO "Application"
         ("id", "workspaceId", "name", "slug", "status", "publishedVersion", "createdBy", "updatedAt")
       VALUES ($1, $2, $3, $4, 'ACTIVE', 1, $5, CURRENT_TIMESTAMP)`,
      [
        applicationId,
        workspaceId,
        `Schema audit ${suffix}`,
        `schema-${suffix}-${runId}`,
        id.user,
      ],
    );
  await client.query(
    `INSERT INTO "ApplicationDraft" ("id", "applicationId", "revision", "updatedBy", "updatedAt")
     VALUES ($1, $2, 1, $3, CURRENT_TIMESTAMP), ($4, $5, 1, $3, CURRENT_TIMESTAMP)`,
    [id.draftA, id.appA, id.user, id.draftB, id.appB],
  );
  for (const [modelId, applicationId, key] of [
    [id.model1, id.appA, 'first'],
    [id.model2, id.appA, 'second'],
    [id.modelB, id.appB, 'foreign'],
  ])
    await client.query(
      `INSERT INTO "DataModel"
         ("id", "applicationId", "key", "name", "pluralName", "status", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, 'ACTIVE', CURRENT_TIMESTAMP)`,
      [modelId, applicationId, key, key, `${key}s`],
    );
  for (const [fieldId, modelId, key] of [
    [id.field1, id.model1, 'value_one'],
    [id.field2, id.model2, 'value_two'],
    [id.fieldB, id.modelB, 'value_foreign'],
  ])
    await client.query(
      `INSERT INTO "DataField"
         ("id", "modelId", "key", "label", "type", "updatedAt")
       VALUES ($1, $2, $3, $4, 'TEXT', CURRENT_TIMESTAMP)`,
      [fieldId, modelId, key, key],
    );
  await client.query(
    `INSERT INTO "PublishedVersion"
       ("id", "applicationId", "version", "draftRevision", "snapshot", "publishedBy")
     VALUES ($1, $2, 1, 1, '{}'::jsonb, $3),
            ($4, $5, 1, 1, '{}'::jsonb, $3)`,
    [id.releaseA, id.appA, id.user, id.releaseB, id.appB],
  );

  await mustReject(
    'explicit ACTIVE insert cannot bypass the plan lifecycle',
    `INSERT INTO "SchemaChangePlan" (
       "id", "applicationId", "modelId", "fieldId", "status", "version",
       "sourcePublishedVersion", "sourceDraftRevision", "sourceModelVersion",
       "sourceFieldVersion", "targetDraftRevision", "targetModelVersion",
       "targetFieldVersion", "sourceConstraints", "targetConstraints", "backfill",
       "validatedAt", "backfillStartedAt", "readyAt", "activatedAt",
       "activatedVersionId", "createdBy", "updatedBy", "updatedAt"
     ) VALUES (
       $1, $2, $3, $4, 'ACTIVE', 4, 1, 1, 1, 1, 2, 2, 2,
       $5::jsonb, $6::jsonb, '{}'::jsonb,
       CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
       $7, $8, $8, CURRENT_TIMESTAMP
     )`,
    [
      randomUUID(),
      id.appA,
      id.model2,
      id.field2,
      JSON.stringify(source),
      JSON.stringify(target),
      id.releaseA,
      id.user,
    ],
  );
  await mustReject(
    'noncanonical PROPOSED insert is rejected',
    `INSERT INTO "SchemaChangePlan" (
       "id", "applicationId", "modelId", "fieldId", "status", "version",
       "sourcePublishedVersion", "sourceDraftRevision", "sourceModelVersion",
       "sourceFieldVersion", "sourceConstraints", "targetConstraints", "backfill",
       "createdBy", "updatedBy", "updatedAt"
     ) VALUES (
       $1, $2, $3, $4, 'PROPOSED', 2, 1, 1, 1, 1,
       $5::jsonb, $6::jsonb, '{}'::jsonb, $7, $7, CURRENT_TIMESTAMP
     )`,
    [
      randomUUID(),
      id.appA,
      id.model2,
      id.field2,
      JSON.stringify(source),
      JSON.stringify(target),
      id.user,
    ],
  );

  await client.query(insertPlanSql, [
    id.plan1,
    id.appA,
    id.model1,
    id.field1,
    JSON.stringify(source),
    JSON.stringify(target),
    id.user,
  ]);
  pass('valid tenant-scoped plan can be inserted');

  await mustReject(
    'partial unique index rejects a second unresolved model plan',
    insertPlanSql,
    [
      randomUUID(),
      id.appA,
      id.model1,
      id.field1,
      JSON.stringify(source),
      JSON.stringify(target),
      id.user,
    ],
    '23505',
  );
  await mustReject(
    'composite application/model FK rejects a cross-tenant plan',
    insertPlanSql,
    [
      randomUUID(),
      id.appB,
      id.model2,
      id.field2,
      JSON.stringify(source),
      JSON.stringify(target),
      id.user,
    ],
    '23503',
  );
  await mustReject(
    'composite model/field FK rejects a cross-model field',
    insertPlanSql,
    [
      randomUUID(),
      id.appA,
      id.model2,
      id.field1,
      JSON.stringify(source),
      JSON.stringify(target),
      id.user,
    ],
    '23503',
  );
  await mustReject(
    'plan snapshots are immutable',
    `UPDATE "SchemaChangePlan" SET "targetConstraints" = '{}'::jsonb, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = $1`,
    [id.plan1],
  );
  await mustReject(
    'backfill instructions are immutable',
    `UPDATE "SchemaChangePlan" SET "backfill" = '{"defaultProvided":true,"defaultValue":"x"}'::jsonb, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = $1`,
    [id.plan1],
  );
  await mustReject(
    'illegal PROPOSED to READY transition is rejected',
    `UPDATE "SchemaChangePlan" SET "status" = 'READY', "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = $1`,
    [id.plan1],
  );
  await mustReject(
    'activation metadata cannot be pre-seeded',
    `UPDATE "SchemaChangePlan" SET "activatedAt" = CURRENT_TIMESTAMP, "activatedVersionId" = $2, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = $1`,
    [id.plan1, id.releaseA],
  );

  await client.query(
    `UPDATE "SchemaChangePlan"
     SET "status" = 'VALIDATED', "validatedAt" = CURRENT_TIMESTAMP,
         "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
     WHERE "id" = $1`,
    [id.plan1],
  );
  await client.query(
    `UPDATE "SchemaChangePlan"
     SET "status" = 'BACKFILLING', "backfillStartedAt" = CURRENT_TIMESTAMP,
         "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
     WHERE "id" = $1`,
    [id.plan1],
  );
  await mustReject(
    'READY requires complete counters and target version bindings',
    `UPDATE "SchemaChangePlan"
     SET "status" = 'READY', "readyAt" = CURRENT_TIMESTAMP,
         "totalRecords" = 1, "processedRecords" = 0,
         "targetDraftRevision" = 2, "targetModelVersion" = 2, "targetFieldVersion" = 2,
         "updatedAt" = CURRENT_TIMESTAMP
     WHERE "id" = $1`,
    [id.plan1],
  );
  await client.query(
    `UPDATE "SchemaChangePlan"
     SET "status" = 'READY', "readyAt" = CURRENT_TIMESTAMP,
         "targetDraftRevision" = 2, "targetModelVersion" = 2, "targetFieldVersion" = 2,
         "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
     WHERE "id" = $1`,
    [id.plan1],
  );
  await mustReject(
    'READY target bindings cannot be rewritten in place',
    `UPDATE "SchemaChangePlan" SET "targetDraftRevision" = 3, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = $1`,
    [id.plan1],
  );
  await client.query(
    `UPDATE "SchemaChangePlan"
     SET "status" = 'ACTIVE', "activatedAt" = CURRENT_TIMESTAMP,
         "activatedVersionId" = $2, "version" = "version" + 1,
         "updatedAt" = CURRENT_TIMESTAMP
     WHERE "id" = $1`,
    [id.plan1, id.releaseA],
  );
  await mustReject(
    'ACTIVE plans are immutable',
    `UPDATE "SchemaChangePlan" SET "impact" = '{"changed":true}'::jsonb, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = $1`,
    [id.plan1],
  );
  await mustReject(
    'plan history cannot be deleted directly',
    `DELETE FROM "SchemaChangePlan" WHERE "id" = $1`,
    [id.plan1],
    '55000',
  );
  const activeSuccessor = randomUUID();
  await client.query(insertPlanSql, [
    activeSuccessor,
    id.appA,
    id.model1,
    id.field1,
    JSON.stringify(source),
    JSON.stringify(target),
    id.user,
  ]);
  pass('ACTIVE history releases the model plan slot');

  await client.query(insertPlanSql, [
    id.plan2,
    id.appA,
    id.model2,
    id.field2,
    JSON.stringify(source),
    JSON.stringify(target),
    id.user,
  ]);
  await client.query(
    `UPDATE "SchemaChangePlan"
     SET "status" = 'FAILED', "failedAt" = CURRENT_TIMESTAMP,
         "lastErrorCode" = 'AUDIT_FAILURE', "version" = "version" + 1,
         "updatedAt" = CURRENT_TIMESTAMP
     WHERE "id" = $1`,
    [id.plan2],
  );
  await mustReject(
    'rolledBackAt and rolledBackBy must be set together',
    `UPDATE "SchemaChangePlan" SET "rolledBackBy" = $2, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = $1`,
    [id.plan2, id.user],
  );
  await client.query(
    `UPDATE "SchemaChangePlan"
     SET "rolledBackAt" = CURRENT_TIMESTAMP, "rolledBackBy" = $2,
         "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
     WHERE "id" = $1`,
    [id.plan2, id.user],
  );
  await mustReject(
    'rolled-back plans are terminal',
    `UPDATE "SchemaChangePlan" SET "status" = 'PROPOSED', "failedAt" = NULL, "rolledBackAt" = NULL, "rolledBackBy" = NULL, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = $1`,
    [id.plan2],
  );
  const rollbackSuccessor = randomUUID();
  await client.query(insertPlanSql, [
    rollbackSuccessor,
    id.appA,
    id.model2,
    id.field2,
    JSON.stringify(source),
    JSON.stringify(target),
    id.user,
  ]);
  pass('rolled-back FAILED history releases the model plan slot');

  await client.query(insertPlanSql, [
    id.planB,
    id.appB,
    id.modelB,
    id.fieldB,
    JSON.stringify(source),
    JSON.stringify(target),
    id.user,
  ]);
  await client.query(
    `UPDATE "SchemaChangePlan"
     SET "status" = 'VALIDATED', "validatedAt" = CURRENT_TIMESTAMP,
         "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
     WHERE "id" = $1`,
    [id.planB],
  );
  await client.query(
    `UPDATE "SchemaChangePlan"
     SET "status" = 'BACKFILLING', "backfillStartedAt" = CURRENT_TIMESTAMP,
         "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
     WHERE "id" = $1`,
    [id.planB],
  );
  await client.query(
    `UPDATE "SchemaChangePlan"
     SET "status" = 'READY', "readyAt" = CURRENT_TIMESTAMP,
         "targetDraftRevision" = 2, "targetModelVersion" = 2, "targetFieldVersion" = 2,
         "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
     WHERE "id" = $1`,
    [id.planB],
  );
  await mustReject(
    'activated release composite FK rejects a cross-tenant release',
    `UPDATE "SchemaChangePlan"
     SET "status" = 'ACTIVE', "activatedAt" = CURRENT_TIMESTAMP,
         "activatedVersionId" = $2, "version" = "version" + 1,
         "updatedAt" = CURRENT_TIMESTAMP
     WHERE "id" = $1`,
    [id.planB, id.releaseA],
    '23503',
  );
  await client.query(
    `UPDATE "SchemaChangePlan"
     SET "status" = 'ACTIVE', "activatedAt" = CURRENT_TIMESTAMP,
         "activatedVersionId" = $2, "version" = "version" + 1,
         "updatedAt" = CURRENT_TIMESTAMP
     WHERE "id" = $1`,
    [id.planB, id.releaseB],
  );
  await client.query(`DELETE FROM "Application" WHERE "id" = $1`, [id.appB]);
  const cascaded = await client.query(
    `SELECT
       (SELECT count(*)::int FROM "SchemaChangePlan" WHERE "id" = $1) AS plans,
       (SELECT count(*)::int FROM "PublishedVersion" WHERE "id" = $2) AS releases`,
    [id.planB, id.releaseB],
  );
  assert(
    cascaded.rows[0].plans === 0 && cascaded.rows[0].releases === 0,
    'application deletion cascades through active plan and activated release history',
  );

  await client.query('ROLLBACK');
  console.log('Schema-change plan database audit passed.');
} catch (error) {
  try {
    await client.query('ROLLBACK');
  } catch {}
  console.error(error);
  process.exitCode = 1;
} finally {
  await client.end();
}
