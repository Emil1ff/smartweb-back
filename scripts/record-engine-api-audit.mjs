import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import {
  cleanupAuditBillingAccounts,
  grantAuditPlan,
} from './lib/platform-account-audit-fixture.mjs';

const baseUrl =
  process.env.RECORD_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api';
const runId = Date.now().toString().slice(-9);
const password = 'RecordAudit123!';
const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString:
      process.env.DATABASE_URL ??
      'postgresql://postgres:1234@127.0.0.1:5433/smart_back',
  }),
});
const state = { users: [], workspaceIds: [], aggregateIds: [] };
const checks = [];
const publishFailpoint = {
  functionName: `record_audit_fail_schema_activation_${runId}`,
  triggerName: `zz_record_audit_fail_schema_activation_${runId}`,
};

function assert(condition, message, details) {
  if (!condition)
    throw new Error(
      `${message}${details ? `: ${JSON.stringify(details)}` : ''}`,
    );
}

function assertSnapshotEqual(actual, expected, message) {
  assert(JSON.stringify(actual) === JSON.stringify(expected), message, {
    expected,
    actual,
  });
}

async function publishState(applicationId, planId) {
  const [
    application,
    draft,
    releaseCount,
    latestRelease,
    plan,
    auditCount,
    outboxCount,
  ] = await Promise.all([
    prisma.application.findUniqueOrThrow({
      where: { id: applicationId },
      select: { publishedVersion: true, status: true, version: true },
    }),
    prisma.applicationDraft.findUniqueOrThrow({
      where: { applicationId },
      select: {
        revision: true,
        lastValidation: true,
        lastValidatedAt: true,
        lastValidationValid: true,
        updatedBy: true,
        updatedAt: true,
      },
    }),
    prisma.publishedVersion.count({ where: { applicationId } }),
    prisma.publishedVersion.findFirst({
      where: { applicationId },
      orderBy: { version: 'desc' },
      select: { id: true, version: true, draftRevision: true },
    }),
    prisma.schemaChangePlan.findUniqueOrThrow({
      where: { id: planId },
      select: {
        status: true,
        version: true,
        activatedVersionId: true,
        activatedAt: true,
        updatedAt: true,
      },
    }),
    prisma.auditLog.count({ where: { applicationId } }),
    prisma.outboxEvent.count({
      where: { aggregateId: { in: [applicationId, planId] } },
    }),
  ]);
  return {
    application,
    draft,
    releaseCount,
    latestRelease,
    plan,
    auditCount,
    outboxCount,
  };
}

async function installPublishFailpoint(planId) {
  assert(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      planId,
    ),
    'Publish failpoint requires a UUID plan id',
  );
  await prisma.$executeRawUnsafe(`
    CREATE FUNCTION "${publishFailpoint.functionName}"()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $function$
    BEGIN
      RAISE EXCEPTION 'record audit forced schema activation failure'
        USING ERRCODE = 'P0001';
      RETURN NEW;
    END;
    $function$
  `);
  await prisma.$executeRawUnsafe(`
    CREATE TRIGGER "${publishFailpoint.triggerName}"
    BEFORE UPDATE ON "SchemaChangePlan"
    FOR EACH ROW
    WHEN (
      OLD."id" = '${planId}'::uuid AND
      OLD."status" = 'READY' AND
      NEW."status" = 'ACTIVE'
    )
    EXECUTE FUNCTION "${publishFailpoint.functionName}"()
  `);
}

async function dropPublishFailpoint() {
  await prisma.$executeRawUnsafe(
    `DROP TRIGGER IF EXISTS "${publishFailpoint.triggerName}" ON "SchemaChangePlan"`,
  );
  await prisma.$executeRawUnsafe(
    `DROP FUNCTION IF EXISTS "${publishFailpoint.functionName}"()`,
  );
}

async function request(method, path, { token, body, expected = [200] } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      'x-request-id': `record-audit-${runId}`,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = text;
  }
  const passed = expected.includes(response.status);
  checks.push({ method, path, status: response.status, passed });
  console.log(
    `${passed ? 'PASS' : 'FAIL'} ${method.padEnd(6)} ${String(response.status).padEnd(3)} ${path}`,
  );
  assert(passed, `Unexpected HTTP status for ${method} ${path}`, payload);
  return { status: response.status, payload };
}

async function register(label) {
  const result = await request('POST', '/az/auth/register', {
    expected: [201],
    body: {
      username: `record${label}${runId}`,
      email: `record.${label}.${runId}@example.test`,
      password,
    },
  });
  const userId = result.payload.data.user.id;
  state.users.push(userId);
  state.aggregateIds.push(userId, result.payload.data.tokens.sessionId);
  return { id: userId, token: result.payload.data.tokens.accessToken };
}

async function cleanup() {
  if (state.workspaceIds.length)
    await prisma.workspace.deleteMany({
      where: { id: { in: state.workspaceIds } },
    });
  const ids = [
    ...new Set([...state.aggregateIds, ...state.users].filter(Boolean)),
  ];
  if (ids.length) {
    await prisma.outboxEvent.deleteMany({
      where: { aggregateId: { in: ids } },
    });
    await prisma.auditLog.deleteMany({
      where: { userId: { in: state.users } },
    });
  }
  if (state.users.length) {
    await cleanupAuditBillingAccounts(prisma, state.users);
    await prisma.user.deleteMany({ where: { id: { in: state.users } } });
  }
}

async function main() {
  const owner = await register('owner');
  const member = await register('member');
  const outsider = await register('outsider');
  const platformRoot = await register('platformroot');
  await grantAuditPlan(prisma, owner.id);
  const rootRole = await prisma.role.findFirstOrThrow({
    where: { isRoot: true, isActive: true },
    select: { id: true },
  });
  await prisma.userRole.create({
    data: {
      userId: platformRoot.id,
      roleId: rootRole.id,
      assignedBy: 'record-engine-audit',
    },
  });
  const workspaceResult = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: `Record Audit ${runId}`,
      slug: `record-audit-${runId}`,
      type: 'COMPANY',
    },
  });
  const recordWorkspaceId = workspaceResult.payload.data.workspace.id;
  state.workspaceIds.push(recordWorkspaceId);
  state.aggregateIds.push(recordWorkspaceId);
  const appResult = await request(
    'POST',
    `/az/workspaces/${recordWorkspaceId}/applications`,
    {
      token: owner.token,
      expected: [201],
      body: { name: `Record Studio ${runId}`, slug: `record-studio-${runId}` },
    },
  );
  const applicationId = appResult.payload.data.application.id;
  state.aggregateIds.push(applicationId);
  assert(
    (await prisma.applicationMembership.count({
      where: { applicationId, userId: platformRoot.id },
    })) === 0,
    'Platform root unexpectedly became an application member',
  );
  const memberAccess = await prisma.applicationMembership.create({
    data: { applicationId, userId: member.id, role: 'USER' },
  });
  state.aggregateIds.push(memberAccess.id);
  await request('GET', `/az/applications/${applicationId}`, {
    token: outsider.token,
    expected: [404],
  });

  const customerResult = await request(
    'POST',
    `/az/applications/${applicationId}/models`,
    {
      token: owner.token,
      expected: [201],
      body: {
        key: 'customer',
        name: 'Customer',
        pluralName: 'Customers',
        ownershipMode: 'OWNER',
        fields: [
          {
            key: 'name',
            label: 'Name',
            type: 'TEXT',
            required: true,
            indexed: true,
            searchable: true,
            sortable: true,
          },
          {
            key: 'email',
            label: 'Email',
            type: 'EMAIL',
            required: true,
            unique: true,
            searchable: true,
          },
          {
            key: 'age',
            label: 'Age',
            type: 'INTEGER',
            indexed: true,
            sortable: true,
            validation: { min: 0, max: 150 },
          },
          {
            key: 'status',
            label: 'Status',
            type: 'SELECT',
            indexed: true,
            validation: { options: ['lead', 'active'] },
          },
        ],
      },
    },
  );
  const customerModel = customerResult.payload.data.model;
  state.aggregateIds.push(
    customerModel.id,
    ...customerModel.fields.map(({ id }) => id),
  );
  const orderResult = await request(
    'POST',
    `/az/applications/${applicationId}/models`,
    {
      token: owner.token,
      expected: [201],
      body: {
        key: 'order',
        name: 'Order',
        pluralName: 'Orders',
        fields: [
          {
            key: 'total',
            label: 'Total',
            type: 'CURRENCY',
            required: true,
            indexed: true,
            sortable: true,
          },
          {
            key: 'paid',
            label: 'Paid',
            type: 'BOOLEAN',
            required: true,
            defaultValue: false,
            indexed: true,
          },
        ],
      },
    },
  );
  const orderModel = orderResult.payload.data.model;
  state.aggregateIds.push(
    orderModel.id,
    ...orderModel.fields.map(({ id }) => id),
  );
  const relationResult = await request(
    'POST',
    `/az/applications/${applicationId}/relations`,
    {
      token: owner.token,
      expected: [201],
      body: {
        sourceModelId: customerModel.id,
        targetModelId: orderModel.id,
        name: 'Customer orders',
        sourceKey: 'orders',
        targetKey: 'customer',
        type: 'ONE_TO_MANY',
        onDelete: 'RESTRICT',
      },
    },
  );
  const relation = relationResult.payload.data.relation;
  state.aggregateIds.push(relation.id);
  const draftResult = await request(
    'GET',
    `/az/applications/${applicationId}/draft`,
    { token: owner.token },
  );
  await request('POST', `/az/applications/${applicationId}/publish`, {
    token: owner.token,
    expected: [201],
    body: { expectedRevision: draftResult.payload.data.draft.revision },
  });
  await request('GET', `/az/applications/${applicationId}/data/customer`, {
    token: outsider.token,
    expected: [404],
  });

  const rootRecordResult = await request(
    'POST',
    `/az/applications/${applicationId}/data/order`,
    {
      token: platformRoot.token,
      expected: [201],
      body: { data: { total: 1 } },
    },
  );
  const rootRecord = rootRecordResult.payload.data.record;
  state.aggregateIds.push(rootRecord.id);
  assert(
    rootRecord.ownerId === owner.id &&
      rootRecord.assignedTo === owner.id &&
      rootRecord.createdBy === platformRoot.id,
    'Virtual platform root record principals were not delegated to the active application owner',
    rootRecord,
  );

  const orderRecordResult = await request(
    'POST',
    `/az/applications/${applicationId}/data/order`,
    {
      token: owner.token,
      expected: [201],
      body: { data: { total: 125.5 } },
    },
  );
  const orderRecord = orderRecordResult.payload.data.record;
  state.aggregateIds.push(orderRecord.id);
  assert(orderRecord.paid === false, 'Field defaultValue was not applied');
  const ownerRecordResult = await request(
    'POST',
    `/az/applications/${applicationId}/data/customer`,
    {
      token: owner.token,
      expected: [201],
      body: {
        data: {
          name: 'Alice Alpha',
          email: `alice.${runId}@example.test`,
          age: 34,
          status: 'active',
        },
        relations: [{ key: 'orders', recordIds: [orderRecord.id] }],
      },
    },
  );
  let ownerRecord = ownerRecordResult.payload.data.record;
  state.aggregateIds.push(ownerRecord.id);

  const relatedOrders = await request(
    'GET',
    `/az/applications/${applicationId}/data/customer/${ownerRecord.id}/relations/orders`,
    { token: owner.token },
  );
  assert(
    relatedOrders.payload.data.records.length === 1 &&
      relatedOrders.payload.data.records[0].id === orderRecord.id,
    'Relation read endpoint did not return the linked order',
  );

  await request('POST', `/az/applications/${applicationId}/data/customer`, {
    token: owner.token,
    expected: [409],
    body: { data: { name: 'Duplicate', email: `alice.${runId}@example.test` } },
  });
  await request('POST', `/az/applications/${applicationId}/data/customer`, {
    token: owner.token,
    expected: [400],
    body: {
      data: {
        name: 'Wrong Age',
        email: `wrong.${runId}@example.test`,
        age: 'old',
      },
    },
  });
  await request('POST', `/az/applications/${applicationId}/data/customer`, {
    token: owner.token,
    expected: [409],
    body: {
      ownerId: outsider.id,
      data: {
        name: 'Invalid principal',
        email: `principal.${runId}@example.test`,
      },
    },
  });
  await request(
    'GET',
    `/az/applications/${applicationId}/data/customer/${ownerRecord.id}`,
    {
      token: member.token,
      expected: [404],
    },
  );
  const memberEmpty = await request(
    'GET',
    `/az/applications/${applicationId}/data/customer`,
    {
      token: member.token,
    },
  );
  assert(
    memberEmpty.payload.data.records.length === 0,
    'OWNER scope leaked another user record',
  );

  const memberRecordResult = await request(
    'POST',
    `/az/applications/${applicationId}/data/customer`,
    {
      token: member.token,
      expected: [201],
      body: {
        data: {
          name: 'Bob Beta',
          email: `bob.${runId}@example.test`,
          age: 21,
          status: 'lead',
        },
      },
    },
  );
  const memberRecord = memberRecordResult.payload.data.record;
  state.aggregateIds.push(memberRecord.id);
  const memberList = await request(
    'GET',
    `/az/applications/${applicationId}/data/customer`,
    {
      token: member.token,
    },
  );
  assert(
    memberList.payload.data.records.length === 1 &&
      memberList.payload.data.records[0].id === memberRecord.id,
    'OWNER scope did not return only the current user record',
  );

  const noAgeResult = await request(
    'POST',
    `/az/applications/${applicationId}/data/customer`,
    {
      token: owner.token,
      expected: [201],
      body: {
        data: {
          name: 'No Age',
          email: `no-age.${runId}@example.test`,
          status: 'lead',
        },
      },
    },
  );
  state.aggregateIds.push(noAgeResult.payload.data.record.id);

  const sortedWithNull = await request(
    'POST',
    `/az/applications/${applicationId}/data/customer/query`,
    {
      token: owner.token,
      body: { page: 1, limit: 10, sort: 'age', direction: 'ASC' },
    },
  );
  assert(
    sortedWithNull.payload.data.pagination.total === 3 &&
      sortedWithNull.payload.data.records.length === 3 &&
      sortedWithNull.payload.data.records[2].id ===
        noAgeResult.payload.data.record.id,
    'Custom sort dropped or misplaced a record with a null value',
  );

  const inFilter = await request(
    'POST',
    `/az/applications/${applicationId}/data/customer/query`,
    {
      token: owner.token,
      body: {
        filters: [{ field: 'status', operator: 'IN', value: ['active'] }],
      },
    },
  );
  assert(
    inFilter.payload.data.records.length === 1 &&
      inFilter.payload.data.records[0].id === ownerRecord.id,
    'IN filter returned an invalid result',
  );

  const memberCount = await request(
    'POST',
    `/az/applications/${applicationId}/data/customer/aggregate`,
    {
      token: member.token,
      body: { aggregation: 'COUNT' },
    },
  );
  assert(
    memberCount.payload.data.value === 1,
    'COUNT aggregate leaked records outside OWNER scope',
  );

  const ageSum = await request(
    'POST',
    `/az/applications/${applicationId}/data/customer/aggregate`,
    {
      token: owner.token,
      body: { aggregation: 'SUM', field: 'age' },
    },
  );
  assert(
    ageSum.payload.data.value === '55',
    'SUM aggregate returned an invalid value',
  );

  const query = await request(
    'POST',
    `/az/applications/${applicationId}/data/customer/query`,
    {
      token: owner.token,
      body: {
        page: 1,
        limit: 10,
        search: 'alice',
        sort: 'name',
        direction: 'ASC',
        filters: [{ field: 'age', operator: 'GTE', value: 30 }],
      },
    },
  );
  assert(
    query.payload.data.records.length === 1 &&
      query.payload.data.records[0].id === ownerRecord.id,
    'Typed search/filter/sort returned an invalid result',
  );

  const updated = await request(
    'PATCH',
    `/az/applications/${applicationId}/data/customer/${ownerRecord.id}`,
    {
      token: owner.token,
      body: { data: { status: 'lead', age: 35 }, version: ownerRecord.version },
    },
  );
  ownerRecord = updated.payload.data.record;
  await request(
    'PATCH',
    `/az/applications/${applicationId}/data/customer/${ownerRecord.id}`,
    {
      token: owner.token,
      expected: [409],
      body: { data: { age: 36 }, version: ownerRecord.version - 1 },
    },
  );
  await request(
    'DELETE',
    `/az/applications/${applicationId}/data/customer/${ownerRecord.id}`,
    {
      token: owner.token,
      expected: [409],
      body: { expectedVersion: ownerRecord.version },
    },
  );
  await request(
    'PATCH',
    `/az/applications/${applicationId}/relations/${relation.id}`,
    {
      token: owner.token,
      expected: [409],
      body: { onDelete: 'SET_NULL', version: relation.version },
    },
  );
  const relationImpact = await request(
    'POST',
    `/az/applications/${applicationId}/relations/${relation.id}/deletion-impact`,
    { token: owner.token },
  );
  await request(
    'DELETE',
    `/az/applications/${applicationId}/relations/${relation.id}`,
    {
      token: owner.token,
      body: {
        version: relationImpact.payload.data.impact.resource.version,
        impactToken: relationImpact.payload.data.impactToken,
        confirmation: relationImpact.payload.data.requiredConfirmation,
      },
    },
  );
  await request(
    'DELETE',
    `/az/applications/${applicationId}/data/customer/${ownerRecord.id}`,
    {
      token: owner.token,
      expected: [409],
      body: { expectedVersion: ownerRecord.version },
    },
  );
  const relationDraft = await request(
    'GET',
    `/az/applications/${applicationId}/draft`,
    { token: owner.token },
  );
  const relationRelease = await request(
    'POST',
    `/az/applications/${applicationId}/publish`,
    {
      token: owner.token,
      expected: [201],
      body: { expectedRevision: relationDraft.payload.data.draft.revision },
    },
  );
  const stagedFieldResult = await request(
    'POST',
    `/az/applications/${applicationId}/models/${customerModel.id}/fields`,
    {
      token: owner.token,
      expected: [201],
      body: {
        key: 'migration_marker',
        label: 'Migration marker',
        type: 'TEXT',
      },
    },
  );
  const stagedField = stagedFieldResult.payload.data.field;
  state.aggregateIds.push(stagedField.id);
  await request(
    'PATCH',
    `/az/applications/${applicationId}/models/${customerModel.id}/fields/${stagedField.id}`,
    {
      token: owner.token,
      expected: [409],
      body: { required: true, version: stagedField.version },
    },
  );
  const migrationModelResult = await request(
    'GET',
    `/az/applications/${applicationId}/models/${customerModel.id}`,
    { token: owner.token },
  );
  const migrationModel = migrationModelResult.payload.data.model;
  const migrationField = migrationModel.fields.find(
    (field) => field.id === stagedField.id,
  );
  const migrationDraft = await request(
    'GET',
    `/az/applications/${applicationId}/draft`,
    { token: owner.token },
  );
  const proposed = await request(
    'POST',
    `/az/applications/${applicationId}/models/${customerModel.id}/fields/${stagedField.id}/change-plans`,
    {
      token: owner.token,
      expected: [201],
      body: {
        expectedPublishedVersion: relationRelease.payload.data.version.version,
        expectedDraftRevision: migrationDraft.payload.data.draft.revision,
        expectedModelVersion: migrationModel.version,
        expectedFieldVersion: migrationField.version,
        required: true,
        indexed: true,
        backfillDefaultProvided: true,
        backfillDefault: 'migrated',
      },
    },
  );
  let migrationPlan = proposed.payload.data.plan;
  state.aggregateIds.push(migrationPlan.id);
  const migrationRecords = await prisma.applicationRecord.findMany({
    where: {
      applicationId,
      modelId: customerModel.id,
      deletedAt: null,
    },
    orderBy: { id: 'asc' },
    select: { id: true },
  });
  assert(
    migrationRecords.length >= 3,
    'Schema-change resumability fixture requires at least three records',
    migrationRecords,
  );
  const validated = await request(
    'POST',
    `/az/applications/${applicationId}/schema-change-plans/${migrationPlan.id}/validate`,
    {
      token: owner.token,
      body: { expectedVersion: migrationPlan.version },
    },
  );
  migrationPlan = validated.payload.data.plan;
  const validatedVersion = migrationPlan.version;
  const firstBackfill = await request(
    'POST',
    `/az/applications/${applicationId}/schema-change-plans/${migrationPlan.id}/backfill`,
    {
      token: owner.token,
      body: { expectedVersion: migrationPlan.version, batchSize: 1 },
    },
  );
  migrationPlan = firstBackfill.payload.data.plan;
  assert(
    migrationPlan.status === 'BACKFILLING' &&
      migrationPlan.processedRecords === 1 &&
      migrationPlan.progress.processed === 1 &&
      migrationPlan.cursorRecordId === migrationRecords[0].id &&
      migrationPlan.version === validatedVersion + 2,
    'First one-row batch did not persist its cursor, progress, and transition version',
    migrationPlan,
  );
  const backfillingWrite = await request(
    'PATCH',
    `/az/applications/${applicationId}/data/customer/${ownerRecord.id}`,
    {
      token: owner.token,
      expected: [409],
      body: { data: { age: 36 }, version: ownerRecord.version },
    },
  );
  assert(
    backfillingWrite.payload.code === 'SCHEMA_CHANGE_WRITE_FROZEN',
    'BACKFILLING did not expose the model write fence',
    backfillingWrite.payload,
  );
  const resumedPlanResult = await request(
    'GET',
    `/az/applications/${applicationId}/schema-change-plans/${migrationPlan.id}`,
    { token: owner.token },
  );
  const resumedPlan = resumedPlanResult.payload.data.plan;
  assert(
    resumedPlan.status === 'BACKFILLING' &&
      resumedPlan.version === migrationPlan.version &&
      resumedPlan.processedRecords === migrationPlan.processedRecords &&
      resumedPlan.cursorRecordId === migrationPlan.cursorRecordId,
    'Reloaded schema-change plan lost its resumable cursor or version',
    resumedPlan,
  );
  migrationPlan = resumedPlan;
  for (
    let batch = 1;
    migrationPlan.status !== 'READY' && batch < 20;
    batch += 1
  ) {
    const previous = migrationPlan;
    const backfilled = await request(
      'POST',
      `/az/applications/${applicationId}/schema-change-plans/${migrationPlan.id}/backfill`,
      {
        token: owner.token,
        body: { expectedVersion: migrationPlan.version, batchSize: 1 },
      },
    );
    migrationPlan = backfilled.payload.data.plan;
    assert(
      migrationPlan.version === previous.version + 1 &&
        migrationPlan.processedRecords === previous.processedRecords + 1 &&
        migrationPlan.cursorRecordId > previous.cursorRecordId,
      'A resumed one-row batch did not advance cursor, progress, and version monotonically',
      { previous, current: migrationPlan },
    );
  }
  assert(
    migrationPlan.status === 'READY' &&
      migrationPlan.progress.processed === migrationPlan.progress.total,
    'Schema-change plan did not finish its resumable backfill',
  );
  const readyWrite = await request(
    'PATCH',
    `/az/applications/${applicationId}/data/customer/${ownerRecord.id}`,
    {
      token: owner.token,
      expected: [409],
      body: { data: { age: 36 }, version: ownerRecord.version },
    },
  );
  assert(
    readyWrite.payload.code === 'SCHEMA_CHANGE_WRITE_FROZEN',
    'READY did not preserve the model write fence',
    readyWrite.payload,
  );
  const migrationReadyDraft = await request(
    'GET',
    `/az/applications/${applicationId}/draft`,
    { token: owner.token },
  );
  const beforeFailedPublish = await publishState(
    applicationId,
    migrationPlan.id,
  );
  let failedPublish;
  try {
    await installPublishFailpoint(migrationPlan.id);
    failedPublish = await request(
      'POST',
      `/az/applications/${applicationId}/publish`,
      {
        token: owner.token,
        expected: [500],
        body: {
          expectedRevision: migrationReadyDraft.payload.data.draft.revision,
        },
      },
    );
  } finally {
    await dropPublishFailpoint();
  }
  assert(
    failedPublish.payload.code === 'INTERNAL_ERROR',
    'Scoped publish failpoint did not surface as an atomic server failure',
    failedPublish.payload,
  );
  const afterFailedPublish = await publishState(
    applicationId,
    migrationPlan.id,
  );
  assertSnapshotEqual(
    afterFailedPublish,
    beforeFailedPublish,
    'Failed plan activation changed a release pointer, draft, release row, plan, audit, or outbox row',
  );
  const activatedRelease = await request(
    'POST',
    `/az/applications/${applicationId}/publish`,
    {
      token: owner.token,
      expected: [201],
      body: {
        expectedRevision: migrationReadyDraft.payload.data.draft.revision,
      },
    },
  );
  const activatedVersion = activatedRelease.payload.data.version;
  state.aggregateIds.push(activatedVersion.id);
  assert(
    activatedVersion.version ===
      relationRelease.payload.data.version.version + 1,
    'Schema-change publish did not advance the release exactly once',
    activatedVersion,
  );
  const activePlanResult = await request(
    'GET',
    `/az/applications/${applicationId}/schema-change-plans/${migrationPlan.id}`,
    { token: owner.token },
  );
  migrationPlan = activePlanResult.payload.data.plan;
  assert(
    migrationPlan.status === 'ACTIVE' &&
      migrationPlan.activatedVersionId === activatedVersion.id &&
      migrationPlan.version === beforeFailedPublish.plan.version + 1,
    'Successful publish did not bind the READY plan to its immutable release',
    migrationPlan,
  );
  const migrationIndexRows = await prisma.recordIndexValue.findMany({
    where: {
      applicationId,
      modelId: customerModel.id,
      fieldId: stagedField.id,
    },
    orderBy: { recordId: 'asc' },
    select: { recordId: true, normalizedValue: true },
  });
  assert(
    migrationIndexRows.length === migrationRecords.length &&
      migrationIndexRows.every(
        (row, index) =>
          row.recordId === migrationRecords[index].id &&
          row.normalizedValue === 'migrated',
      ),
    'ACTIVE schema change did not retain a complete field index projection',
    migrationIndexRows,
  );
  assert(
    (await prisma.recordUniqueValue.count({
      where: { applicationId, fieldId: stagedField.id },
    })) === 0,
    'Non-unique schema change created a unique projection',
  );
  const migratedOwner = await request(
    'GET',
    `/az/applications/${applicationId}/data/customer/${ownerRecord.id}`,
    { token: owner.token },
  );
  ownerRecord = migratedOwner.payload.data.record;
  assert(
    ownerRecord.migration_marker === 'migrated',
    'Published schema change did not expose the backfilled required value',
  );

  const rollbackFieldResult = await request(
    'POST',
    `/az/applications/${applicationId}/models/${customerModel.id}/fields`,
    {
      token: owner.token,
      expected: [201],
      body: {
        key: 'rollback_marker',
        label: 'Rollback marker',
        type: 'TEXT',
      },
    },
  );
  const rollbackField = rollbackFieldResult.payload.data.field;
  state.aggregateIds.push(rollbackField.id);
  const rollbackModelResult = await request(
    'GET',
    `/az/applications/${applicationId}/models/${customerModel.id}`,
    { token: owner.token },
  );
  const rollbackModel = rollbackModelResult.payload.data.model;
  const currentRollbackField = rollbackModel.fields.find(
    (field) => field.id === rollbackField.id,
  );
  const rollbackDraft = await request(
    'GET',
    `/az/applications/${applicationId}/draft`,
    { token: owner.token },
  );
  const rollbackProposed = await request(
    'POST',
    `/az/applications/${applicationId}/models/${customerModel.id}/fields/${rollbackField.id}/change-plans`,
    {
      token: owner.token,
      expected: [201],
      body: {
        expectedPublishedVersion: activatedVersion.version,
        expectedDraftRevision: rollbackDraft.payload.data.draft.revision,
        expectedModelVersion: rollbackModel.version,
        expectedFieldVersion: currentRollbackField.version,
        required: true,
        indexed: true,
        backfillDefaultProvided: true,
        backfillDefault: 'rollback-retained',
      },
    },
  );
  let rollbackPlan = rollbackProposed.payload.data.plan;
  state.aggregateIds.push(rollbackPlan.id);
  const rollbackValidated = await request(
    'POST',
    `/az/applications/${applicationId}/schema-change-plans/${rollbackPlan.id}/validate`,
    {
      token: owner.token,
      body: { expectedVersion: rollbackPlan.version },
    },
  );
  rollbackPlan = rollbackValidated.payload.data.plan;
  const partialBackfill = await request(
    'POST',
    `/az/applications/${applicationId}/schema-change-plans/${rollbackPlan.id}/backfill`,
    {
      token: owner.token,
      body: { expectedVersion: rollbackPlan.version, batchSize: 1 },
    },
  );
  rollbackPlan = partialBackfill.payload.data.plan;
  assert(
    rollbackPlan.status === 'BACKFILLING' &&
      rollbackPlan.processedRecords === 1 &&
      rollbackPlan.cursorRecordId === migrationRecords[0].id,
    'Partial rollback fixture did not stop after one durable batch',
    rollbackPlan,
  );
  const partialRowsBeforeRollback = await prisma.applicationRecord.findMany({
    where: {
      applicationId,
      modelId: customerModel.id,
      deletedAt: null,
    },
    orderBy: { id: 'asc' },
    select: { id: true, data: true },
  });
  const defaultFilledRows = partialRowsBeforeRollback.filter(
    ({ data }) => data?.rollback_marker === 'rollback-retained',
  );
  assert(
    defaultFilledRows.length === 1 &&
      defaultFilledRows[0].id === rollbackPlan.cursorRecordId &&
      (await prisma.recordIndexValue.count({
        where: { applicationId, fieldId: rollbackField.id },
      })) === 1,
    'Partial batch did not persist exactly one default and index projection',
    { defaultFilledRows, rollbackPlan },
  );
  const rolledBackResult = await request(
    'POST',
    `/az/applications/${applicationId}/schema-change-plans/${rollbackPlan.id}/rollback`,
    {
      token: owner.token,
      body: { expectedVersion: rollbackPlan.version },
    },
  );
  rollbackPlan = rolledBackResult.payload.data.plan;
  assert(
    rollbackPlan.status === 'FAILED' &&
      Boolean(rollbackPlan.rolledBackAt) &&
      rollbackPlan.lastErrorCode === 'SCHEMA_CHANGE_ROLLED_BACK' &&
      rollbackPlan.allowedActions.length === 0,
    'Partial plan rollback did not become terminal',
    rollbackPlan,
  );
  const partialRowsAfterRollback = await prisma.applicationRecord.findMany({
    where: {
      applicationId,
      modelId: customerModel.id,
      deletedAt: null,
    },
    orderBy: { id: 'asc' },
    select: { id: true, data: true },
  });
  const retainedRows = partialRowsAfterRollback.filter(
    ({ data }) => data?.rollback_marker === 'rollback-retained',
  );
  const restoredRollbackField = await prisma.dataField.findUniqueOrThrow({
    where: { id: rollbackField.id },
    select: { required: true, unique: true, indexed: true, version: true },
  });
  assert(
    retainedRows.length === 1 &&
      retainedRows[0].id === rollbackPlan.cursorRecordId &&
      restoredRollbackField.required === false &&
      restoredRollbackField.unique === false &&
      restoredRollbackField.indexed === false &&
      restoredRollbackField.version === currentRollbackField.version &&
      (await prisma.recordIndexValue.count({
        where: { applicationId, fieldId: rollbackField.id },
      })) === 0 &&
      (await prisma.recordUniqueValue.count({
        where: { applicationId, fieldId: rollbackField.id },
      })) === 0,
    'Rollback did not retain safe data while removing additive projections and target constraints',
    { retainedRows, restoredRollbackField },
  );
  const ownerAfterRollback = await request(
    'GET',
    `/az/applications/${applicationId}/data/customer/${ownerRecord.id}`,
    { token: owner.token },
  );
  const unblockedAfterPartialRollback = await request(
    'PATCH',
    `/az/applications/${applicationId}/data/customer/${ownerRecord.id}`,
    {
      token: owner.token,
      body: {
        data: {},
        version: ownerAfterRollback.payload.data.record.version,
      },
    },
  );
  ownerRecord = unblockedAfterPartialRollback.payload.data.record;

  const uniqueModelResult = await request(
    'GET',
    `/az/applications/${applicationId}/models/${customerModel.id}`,
    { token: owner.token },
  );
  const uniqueModel = uniqueModelResult.payload.data.model;
  const statusField = uniqueModel.fields.find(({ key }) => key === 'status');
  const uniqueDraft = await request(
    'GET',
    `/az/applications/${applicationId}/draft`,
    { token: owner.token },
  );
  const uniqueProposed = await request(
    'POST',
    `/az/applications/${applicationId}/models/${customerModel.id}/fields/${statusField.id}/change-plans`,
    {
      token: owner.token,
      expected: [201],
      body: {
        expectedPublishedVersion: activatedVersion.version,
        expectedDraftRevision: uniqueDraft.payload.data.draft.revision,
        expectedModelVersion: uniqueModel.version,
        expectedFieldVersion: statusField.version,
        unique: true,
      },
    },
  );
  let uniquePlan = uniqueProposed.payload.data.plan;
  state.aggregateIds.push(uniquePlan.id);
  const uniqueValidated = await request(
    'POST',
    `/az/applications/${applicationId}/schema-change-plans/${uniquePlan.id}/validate`,
    {
      token: owner.token,
      body: { expectedVersion: uniquePlan.version },
    },
  );
  uniquePlan = uniqueValidated.payload.data.plan;
  assert(
    uniquePlan.status === 'FAILED' &&
      uniquePlan.lastErrorCode === 'SCHEMA_CHANGE_VALIDATION_FAILED' &&
      uniquePlan.lastErrorMetadata?.duplicateValues > 0 &&
      uniquePlan.lastErrorMetadata?.validationComplete === true &&
      uniqueValidated.payload.data.preflightPassed === false,
    'Duplicate unique preflight did not fail closed',
    uniqueValidated.payload.data,
  );
  const failedPlanWrite = await request(
    'PATCH',
    `/az/applications/${applicationId}/data/customer/${ownerRecord.id}`,
    {
      token: owner.token,
      expected: [409],
      body: { data: {}, version: ownerRecord.version },
    },
  );
  assert(
    failedPlanWrite.payload.code === 'SCHEMA_CHANGE_WRITE_FROZEN',
    'FAILED plan did not keep runtime writes frozen before rollback',
    failedPlanWrite.payload,
  );
  const blockedUniquePublish = await request(
    'POST',
    `/az/applications/${applicationId}/publish`,
    {
      token: owner.token,
      expected: [409],
      body: { expectedRevision: uniqueDraft.payload.data.draft.revision },
    },
  );
  assert(
    blockedUniquePublish.payload.code === 'SCHEMA_CHANGE_PLAN_BLOCKS_PUBLISH',
    'FAILED unique plan did not block publication',
    blockedUniquePublish.payload,
  );
  const rolledBackUnique = await request(
    'POST',
    `/az/applications/${applicationId}/schema-change-plans/${uniquePlan.id}/rollback`,
    {
      token: owner.token,
      body: { expectedVersion: uniquePlan.version },
    },
  );
  uniquePlan = rolledBackUnique.payload.data.plan;
  assert(
    uniquePlan.status === 'FAILED' && Boolean(uniquePlan.rolledBackAt),
    'FAILED unique plan did not release its unresolved slot',
    uniquePlan,
  );
  const ownerAfterUniqueRollback = await request(
    'GET',
    `/az/applications/${applicationId}/data/customer/${ownerRecord.id}`,
    { token: owner.token },
  );
  const unblockedAfterUniqueRollback = await request(
    'PATCH',
    `/az/applications/${applicationId}/data/customer/${ownerRecord.id}`,
    {
      token: owner.token,
      body: {
        data: {},
        version: ownerAfterUniqueRollback.payload.data.record.version,
      },
    },
  );
  ownerRecord = unblockedAfterUniqueRollback.payload.data.record;
  const postRollbackRelease = await request(
    'POST',
    `/az/applications/${applicationId}/publish`,
    {
      token: owner.token,
      expected: [201],
      body: { expectedRevision: uniqueDraft.payload.data.draft.revision },
    },
  );
  state.aggregateIds.push(postRollbackRelease.payload.data.version.id);
  assert(
    postRollbackRelease.payload.data.version.version ===
      activatedVersion.version + 1,
    'Rolled-back unique plan did not unblock the next publication',
    postRollbackRelease.payload.data.version,
  );
  const retainedAfterPublish = await request(
    'GET',
    `/az/applications/${applicationId}/data/customer/${retainedRows[0].id}`,
    { token: owner.token },
  );
  assert(
    retainedAfterPublish.payload.data.record.rollback_marker ===
      'rollback-retained',
    'Safe default-filled data was lost after rollback and a later publication',
    retainedAfterPublish.payload.data.record,
  );
  await request(
    'DELETE',
    `/az/applications/${applicationId}/data/customer/${ownerRecord.id}`,
    {
      token: owner.token,
      body: { expectedVersion: ownerRecord.version },
    },
  );
  await request(
    'GET',
    `/az/applications/${applicationId}/data/customer/${ownerRecord.id}`,
    {
      token: owner.token,
      expected: [404],
    },
  );
  const orderStillExists = await request(
    'GET',
    `/az/applications/${applicationId}/data/order/${orderRecord.id}`,
    {
      token: owner.token,
    },
  );
  assert(
    orderStillExists.payload.data.record.id === orderRecord.id,
    'SET_NULL deleted the related record',
  );
  const reusedUnique = await request(
    'POST',
    `/az/applications/${applicationId}/data/customer`,
    {
      token: owner.token,
      expected: [201],
      body: {
        data: {
          name: 'Alice Recreated',
          email: `alice.${runId}@example.test`,
          age: 36,
          migration_marker: 'migrated',
        },
      },
    },
  );
  state.aggregateIds.push(reusedUnique.payload.data.record.id);

  const rbacWorkspace = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: `Record RBAC Audit ${runId}`,
      slug: `record-rbac-audit-${runId}`,
      type: 'COMPANY',
    },
  });
  const rbacWorkspaceId = rbacWorkspace.payload.data.workspace.id;
  state.workspaceIds.push(rbacWorkspaceId);
  state.aggregateIds.push(rbacWorkspaceId);
  const rbacAppResult = await request(
    'POST',
    `/az/workspaces/${rbacWorkspaceId}/applications`,
    {
      token: owner.token,
      expected: [201],
      body: {
        name: `Runtime RBAC ${runId}`,
        slug: `runtime-rbac-${runId}`,
        accessMode: 'RBAC',
      },
    },
  );
  const rbacApplicationId = rbacAppResult.payload.data.application.id;
  state.aggregateIds.push(rbacApplicationId);
  const noteModelResult = await request(
    'POST',
    `/az/applications/${rbacApplicationId}/models`,
    {
      token: owner.token,
      expected: [201],
      body: {
        key: 'note',
        name: 'Note',
        pluralName: 'Notes',
        fields: [
          { key: 'title', label: 'Title', type: 'TEXT', required: true },
        ],
      },
    },
  );
  state.aggregateIds.push(
    noteModelResult.payload.data.model.id,
    ...noteModelResult.payload.data.model.fields.map(({ id }) => id),
  );
  const tagModelResult = await request(
    'POST',
    `/az/applications/${rbacApplicationId}/models`,
    {
      token: owner.token,
      expected: [201],
      body: {
        key: 'tag',
        name: 'Tag',
        pluralName: 'Tags',
        ownershipMode: 'OWNER',
        fields: [{ key: 'name', label: 'Name', type: 'TEXT', required: true }],
      },
    },
  );
  const tagModel = tagModelResult.payload.data.model;
  state.aggregateIds.push(tagModel.id, ...tagModel.fields.map(({ id }) => id));
  const noteTagRelationResult = await request(
    'POST',
    `/az/applications/${rbacApplicationId}/relations`,
    {
      token: owner.token,
      expected: [201],
      body: {
        sourceModelId: tagModel.id,
        targetModelId: noteModelResult.payload.data.model.id,
        name: 'Tag notes',
        sourceKey: 'notes',
        targetKey: 'tag',
        type: 'ONE_TO_MANY',
        onDelete: 'RESTRICT',
      },
    },
  );
  state.aggregateIds.push(noteTagRelationResult.payload.data.relation.id);
  const rbacDraft = await request(
    'GET',
    `/az/applications/${rbacApplicationId}/draft`,
    { token: owner.token },
  );
  await request('POST', `/az/applications/${rbacApplicationId}/publish`, {
    token: owner.token,
    expected: [201],
    body: { expectedRevision: rbacDraft.payload.data.draft.revision },
  });
  const rbacMember = await prisma.applicationMembership.create({
    data: { applicationId: rbacApplicationId, userId: member.id, role: 'USER' },
  });
  state.aggregateIds.push(rbacMember.id);
  const emptyEffectiveAccess = await request(
    'GET',
    `/az/applications/${rbacApplicationId}/access/me`,
    { token: member.token },
  );
  assert(
    emptyEffectiveAccess.payload.data.permissionCodes.length === 0 &&
      emptyEffectiveAccess.payload.data.isOwner === false,
    'Fresh RBAC member received unexpected effective permissions',
  );
  await request('GET', `/az/applications/${rbacApplicationId}/data/note`, {
    token: member.token,
    expected: [403],
  });
  await request(
    'GET',
    `/az/applications/${rbacApplicationId}/data/note/principals?action=Create`,
    {
      token: member.token,
      expected: [403],
    },
  );
  const runtimeRoleResult = await request(
    'POST',
    `/az/applications/${rbacApplicationId}/roles`,
    {
      token: owner.token,
      expected: [201],
      body: { name: 'Note Reader', priority: 50 },
    },
  );
  const runtimeRole = runtimeRoleResult.payload.data.role;
  state.aggregateIds.push(runtimeRole.id);
  const runtimePermissions = await request(
    'GET',
    `/az/applications/${rbacApplicationId}/permissions`,
    { token: owner.token },
  );
  const noteView = runtimePermissions.payload.data.permissions.find(
    ({ code }) => code === 'note.View',
  );
  const noteCreate = runtimePermissions.payload.data.permissions.find(
    ({ code }) => code === 'note.Create',
  );
  const tagView = runtimePermissions.payload.data.permissions.find(
    ({ code }) => code === 'tag.View',
  );
  assert(
    noteView && noteCreate && tagView,
    'Runtime model permissions were not generated for relation scope audit',
  );
  const ownerPrincipalDirectory = await request(
    'GET',
    `/az/applications/${rbacApplicationId}/data/note/principals?action=Create`,
    { token: owner.token },
  );
  assert(
    ownerPrincipalDirectory.payload.data.principals.some(
      ({ id }) => id === member.id,
    ) &&
      !ownerPrincipalDirectory.payload.data.principals.some(
        ({ id }) => id === outsider.id,
      ),
    'Record principal directory did not stay inside active application membership',
    ownerPrincipalDirectory.payload.data,
  );
  const roleWithView = await request(
    'PUT',
    `/az/applications/${rbacApplicationId}/roles/${runtimeRole.id}/permissions`,
    {
      token: owner.token,
      body: {
        permissionIds: [noteView.id],
        recordScopes: { [noteView.id]: 'ASSIGNED' },
        version: runtimeRole.version,
      },
    },
  );
  const memberWithRole = await request(
    'PUT',
    `/az/applications/${rbacApplicationId}/members/${rbacMember.id}/roles`,
    {
      token: owner.token,
      body: { roleIds: [runtimeRole.id], version: rbacMember.version },
    },
  );
  const readerEffectiveAccess = await request(
    'GET',
    `/az/applications/${rbacApplicationId}/access/me`,
    { token: member.token },
  );
  assert(
    readerEffectiveAccess.payload.data.permissionCodes.length === 1 &&
      readerEffectiveAccess.payload.data.permissionCodes[0] === 'note.View',
    'Effective access did not reflect the assigned application role',
  );
  const assignedNote = await request(
    'POST',
    `/az/applications/${rbacApplicationId}/data/note`,
    {
      token: owner.token,
      expected: [201],
      body: { assignedTo: member.id, data: { title: 'Member note' } },
    },
  );
  const hiddenNote = await request(
    'POST',
    `/az/applications/${rbacApplicationId}/data/note`,
    {
      token: owner.token,
      expected: [201],
      body: { assignedTo: owner.id, data: { title: 'Other note' } },
    },
  );
  state.aggregateIds.push(
    assignedNote.payload.data.record.id,
    hiddenNote.payload.data.record.id,
  );
  const ownerTag = await request(
    'POST',
    `/az/applications/${rbacApplicationId}/data/tag`,
    {
      token: owner.token,
      expected: [201],
      body: { data: { name: 'Owner tag' } },
    },
  );
  state.aggregateIds.push(ownerTag.payload.data.record.id);
  const scopedNotes = await request(
    'GET',
    `/az/applications/${rbacApplicationId}/data/note`,
    {
      token: member.token,
    },
  );
  assert(
    scopedNotes.payload.data.pagination.total === 1 &&
      scopedNotes.payload.data.records[0].id ===
        assignedNote.payload.data.record.id,
    'ASSIGNED record scope leaked another principal record',
    scopedNotes.payload.data,
  );
  await request('POST', `/az/applications/${rbacApplicationId}/data/note`, {
    token: member.token,
    expected: [403],
    body: { data: { title: 'Denied note' } },
  });
  const roleWithCreate = await request(
    'PUT',
    `/az/applications/${rbacApplicationId}/roles/${runtimeRole.id}/permissions`,
    {
      token: owner.token,
      body: {
        permissionIds: [noteView.id, noteCreate.id],
        recordScopes: {
          [noteView.id]: 'ASSIGNED',
          [noteCreate.id]: 'ALL',
        },
        version: roleWithView.payload.data.role.version,
      },
    },
  );
  await request('POST', `/az/applications/${rbacApplicationId}/data/note`, {
    token: member.token,
    expected: [403],
    body: {
      data: { title: 'Denied hidden relation' },
      relations: [{ key: 'tag', recordIds: [ownerTag.payload.data.record.id] }],
    },
  });
  await request(
    'PUT',
    `/az/applications/${rbacApplicationId}/roles/${runtimeRole.id}/permissions`,
    {
      token: owner.token,
      body: {
        permissionIds: [noteView.id, noteCreate.id, tagView.id],
        recordScopes: {
          [noteView.id]: 'ASSIGNED',
          [noteCreate.id]: 'ALL',
          [tagView.id]: 'ALL',
        },
        version: roleWithCreate.payload.data.role.version,
      },
    },
  );
  const delegatedPrincipalDirectory = await request(
    'GET',
    `/az/applications/${rbacApplicationId}/data/note/principals?action=Create`,
    { token: member.token },
  );
  assert(
    delegatedPrincipalDirectory.payload.data.principals.some(
      ({ id }) => id === owner.id,
    ),
    'ALL Create scope did not unlock the scoped principal directory',
  );
  const allowedNote = await request(
    'POST',
    `/az/applications/${rbacApplicationId}/data/note`,
    {
      token: member.token,
      expected: [201],
      body: {
        assignedTo: owner.id,
        data: { title: 'Allowed delegated note' },
        relations: [
          { key: 'tag', recordIds: [ownerTag.payload.data.record.id] },
        ],
      },
    },
  );
  assert(
    allowedNote.payload.data.record.assignedTo === owner.id,
    'ALL Create scope did not preserve delegated record assignment',
  );
  state.aggregateIds.push(allowedNote.payload.data.record.id);
  const allowedRelatedTag = await request(
    'GET',
    `/az/applications/${rbacApplicationId}/data/note/${allowedNote.payload.data.record.id}/relations/tag`,
    { token: owner.token },
  );
  assert(
    allowedRelatedTag.payload.data.records.length === 1 &&
      allowedRelatedTag.payload.data.records[0].id ===
        ownerTag.payload.data.record.id,
    'Related-model View ALL scope did not authorize the selected relation',
  );
  await request(
    'PATCH',
    `/az/applications/${rbacApplicationId}/members/${rbacMember.id}`,
    {
      token: owner.token,
      body: {
        status: 'SUSPENDED',
        version: memberWithRole.payload.data.membership.version,
      },
    },
  );
  await request('GET', `/az/applications/${rbacApplicationId}/data/note`, {
    token: member.token,
    expected: [404],
  });
  await request('GET', `/az/applications/${rbacApplicationId}/access/me`, {
    token: member.token,
    expected: [404],
  });

  console.log(
    `\nRecord engine API audit passed: ${checks.length}/${checks.length}`,
  );
}

try {
  await main();
} catch (error) {
  console.error(
    `\nRecord engine API audit failed: ${error instanceof Error ? error.stack : error}`,
  );
  process.exitCode = 1;
} finally {
  try {
    await dropPublishFailpoint();
  } catch (error) {
    console.error(
      `Failed to remove the scoped publish failpoint: ${error instanceof Error ? error.message : error}`,
    );
    process.exitCode = 1;
  }
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
}
