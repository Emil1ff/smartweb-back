import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { cleanupAuditBillingAccounts } from './lib/platform-account-audit-fixture.mjs';

const baseUrl =
  process.env.SCHEMA_IMPACT_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api';
const runId = Date.now().toString().slice(-9);
const password = 'SchemaImpact123!';
const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString:
      process.env.DATABASE_URL ??
      'postgresql://postgres:1234@127.0.0.1:5433/smart_back',
  }),
});
const state = { users: [], workspaceId: null, aggregateIds: [] };
const checks = [];

function assert(condition, message, details) {
  if (!condition)
    throw new Error(
      `${message}${details ? `: ${JSON.stringify(details)}` : ''}`,
    );
}

async function request(method, path, { token, body, expected = [200] } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      'x-request-id': `schema-impact-audit-${runId}`,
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
      username: `schema${label}${runId}`,
      email: `schema.${label}.${runId}@example.test`,
      password,
      firstName: 'Schema',
      lastName: label,
    },
  });
  const user = result.payload.data.user;
  state.users.push(user.id);
  state.aggregateIds.push(result.payload.data.tokens.sessionId);
  return { id: user.id, token: result.payload.data.tokens.accessToken };
}

async function preview(token, path) {
  const result = await request('POST', path, { token });
  return result.payload.data;
}

function confirmation(previewResult) {
  return {
    version: previewResult.impact.resource.version,
    impactToken: previewResult.impactToken,
    confirmation: previewResult.requiredConfirmation,
  };
}

async function cleanup() {
  if (state.workspaceId)
    await prisma.workspace.deleteMany({ where: { id: state.workspaceId } });
  const ids = [...new Set([...state.aggregateIds, ...state.users])];
  if (ids.length)
    await prisma.outboxEvent.deleteMany({
      where: { aggregateId: { in: ids } },
    });
  if (state.users.length) {
    await prisma.auditLog.deleteMany({
      where: { userId: { in: state.users } },
    });
    await cleanupAuditBillingAccounts(prisma, state.users);
    await prisma.user.deleteMany({ where: { id: { in: state.users } } });
  }
}

async function main() {
  const owner = await register('owner');
  const outsider = await register('outsider');
  const workspaceResult = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: `Schema impact ${runId}`,
      slug: `schema-impact-${runId}`,
      type: 'PERSONAL',
    },
  });
  state.workspaceId = workspaceResult.payload.data.workspace.id;
  state.aggregateIds.push(state.workspaceId);

  const applicationResult = await request(
    'POST',
    `/az/workspaces/${state.workspaceId}/applications`,
    {
      token: owner.token,
      expected: [201],
      body: {
        name: `Schema app ${runId}`,
        slug: `schema-app-${runId}`,
        panelName: 'Main',
      },
    },
  );
  const application = applicationResult.payload.data.application;
  const applicationId = application.id;
  state.aggregateIds.push(applicationId);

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
        fields: [
          { key: 'nickname', label: 'Nickname', type: 'TEXT', indexed: true },
        ],
      },
    },
  );
  const customer = customerResult.payload.data.model;
  let nickname = customer.fields.find(({ key }) => key === 'nickname');
  const orderResult = await request(
    'POST',
    `/az/applications/${applicationId}/models`,
    {
      token: owner.token,
      expected: [201],
      body: { key: 'order', name: 'Order', pluralName: 'Orders' },
    },
  );
  const order = orderResult.payload.data.model;
  const emptyResult = await request(
    'POST',
    `/az/applications/${applicationId}/models`,
    {
      token: owner.token,
      expected: [201],
      body: { key: 'temporary', name: 'Temporary', pluralName: 'Temporaries' },
    },
  );
  const emptyModel = emptyResult.payload.data.model;
  state.aggregateIds.push(
    customer.id,
    order.id,
    emptyModel.id,
    ...customer.fields.map(({ id }) => id),
  );

  const relationResult = await request(
    'POST',
    `/az/applications/${applicationId}/relations`,
    {
      token: owner.token,
      expected: [201],
      body: {
        sourceModelId: customer.id,
        targetModelId: order.id,
        name: 'Customer orders',
        sourceKey: 'orders',
        targetKey: 'customer',
        type: 'ONE_TO_MANY',
      },
    },
  );
  const relation = relationResult.payload.data.relation;
  state.aggregateIds.push(relation.id);

  const draft = await request(
    'GET',
    `/az/applications/${applicationId}/draft`,
    { token: owner.token },
  );
  await request('POST', `/az/applications/${applicationId}/publish`, {
    token: owner.token,
    expected: [201],
    body: { expectedRevision: draft.payload.data.draft.revision },
  });
  const orderRecord = await request(
    'POST',
    `/az/applications/${applicationId}/data/order`,
    {
      token: owner.token,
      expected: [201],
      body: { data: {} },
    },
  );
  const customerRecord = await request(
    'POST',
    `/az/applications/${applicationId}/data/customer`,
    {
      token: owner.token,
      expected: [201],
      body: {
        data: { nickname: 'Impact value' },
        relations: [
          { key: 'orders', recordIds: [orderRecord.payload.data.record.id] },
        ],
      },
    },
  );
  state.aggregateIds.push(
    orderRecord.payload.data.record.id,
    customerRecord.payload.data.record.id,
  );

  const relationPath = `/az/applications/${applicationId}/relations/${relation.id}`;
  await request('POST', `${relationPath}/deletion-impact`, {
    token: outsider.token,
    expected: [404],
  });
  const relationPreview = await preview(
    owner.token,
    `${relationPath}/deletion-impact`,
  );
  assert(
    relationPreview.impact.dependencies.recordEdges === 1,
    'Record edge was not detected',
  );
  assert(
    relationPreview.impact.destructive === true,
    'Relation deletion must be destructive',
  );
  await request('DELETE', relationPath, {
    token: owner.token,
    expected: [409],
    body: { ...confirmation(relationPreview), impactToken: '0'.repeat(64) },
  });
  await request('DELETE', relationPath, {
    token: owner.token,
    body: confirmation(relationPreview),
  });
  assert(
    (await prisma.recordRelation.count({
      where: { relationId: relation.id },
    })) === 1,
    'Draft relation deletion removed an edge still used by the active release',
  );

  const fieldPath = `/az/applications/${applicationId}/models/${customer.id}/fields/${nickname.id}`;
  const staleFieldPreview = await preview(
    owner.token,
    `${fieldPath}/deletion-impact`,
  );
  const fieldUpdate = await request('PATCH', fieldPath, {
    token: owner.token,
    body: { label: 'Preferred nickname', version: nickname.version },
  });
  nickname = fieldUpdate.payload.data.field;
  await request('DELETE', fieldPath, {
    token: owner.token,
    expected: [409],
    body: confirmation(staleFieldPreview),
  });
  const fieldPreview = await preview(
    owner.token,
    `${fieldPath}/deletion-impact`,
  );
  assert(
    fieldPreview.impact.dependencies.recordsWithValue === 1,
    'Record field value was not detected',
  );
  assert(
    fieldPreview.impact.dependencies.indexValues === 1,
    'Field index value was not detected',
  );
  await request('DELETE', fieldPath, {
    token: owner.token,
    body: confirmation(fieldPreview),
  });
  const storedRecord = await prisma.applicationRecord.findUniqueOrThrow({
    where: { id: customerRecord.payload.data.record.id },
  });
  assert(
    storedRecord.data.nickname === 'Impact value',
    'Deprecated field value must remain in record JSON',
  );

  const customerPreview = await preview(
    owner.token,
    `/az/applications/${applicationId}/models/${customer.id}/deletion-impact`,
  );
  assert(
    customerPreview.impact.dependencies.activeRecords === 1,
    'Model records were not detected',
  );
  await request(
    'DELETE',
    `/az/applications/${applicationId}/models/${customer.id}`,
    {
      token: owner.token,
      expected: [409],
      body: confirmation(customerPreview),
    },
  );

  const emptyPath = `/az/applications/${applicationId}/models/${emptyModel.id}`;
  const emptyPreview = await preview(
    owner.token,
    `${emptyPath}/deletion-impact`,
  );
  assert(
    emptyPreview.impact.blockers.length === 0,
    'Empty model must not have blockers',
  );
  await request('DELETE', emptyPath, {
    token: owner.token,
    body: confirmation(emptyPreview),
  });

  const events = await prisma.outboxEvent.count({
    where: { aggregateId: { in: [relation.id, nickname.id, emptyModel.id] } },
  });
  assert(events >= 3, 'Schema deletions did not emit outbox events');
  console.log(
    `\nSchema impact API audit passed: ${checks.length}/${checks.length}`,
  );
}

try {
  await main();
} catch (error) {
  console.error(
    `\nSchema impact API audit failed: ${error instanceof Error ? error.stack : error}`,
  );
  process.exitCode = 1;
} finally {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
}
