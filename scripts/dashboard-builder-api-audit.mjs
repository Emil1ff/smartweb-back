import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import {
  cleanupAuditBillingAccounts,
  grantAuditPlan,
} from './lib/platform-account-audit-fixture.mjs';

const baseUrl =
  process.env.BUILDER_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api';
const runId = Date.now().toString().slice(-9);
const password = 'BuilderAudit123!';
const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString:
      process.env.DATABASE_URL ??
      'postgresql://postgres:1234@127.0.0.1:5433/smart_back',
  }),
});

const state = {
  users: [],
  workspaceId: null,
  applicationId: null,
  aggregateIds: [],
};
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
      'x-request-id': `builder-audit-${runId}`,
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

async function deleteSchema(token, path, expected = [200]) {
  const preview = await request('POST', `${path}/deletion-impact`, { token });
  return request('DELETE', path, {
    token,
    expected,
    body: {
      version: preview.payload.data.impact.resource.version,
      impactToken: preview.payload.data.impactToken,
      confirmation: preview.payload.data.requiredConfirmation,
    },
  });
}

async function register(label) {
  const email = `builder.${label}.${runId}@example.test`;
  const result = await request('POST', '/az/auth/register', {
    expected: [201],
    body: {
      username: `builder${label}${runId}`,
      email,
      password,
      firstName: 'Builder',
      lastName: label.toUpperCase(),
    },
  });
  const user = result.payload.data.user;
  state.users.push(user.id);
  state.aggregateIds.push(result.payload.data.tokens.sessionId);
  return {
    id: user.id,
    token: result.payload.data.tokens.accessToken,
  };
}

async function cleanup() {
  if (state.workspaceId)
    await prisma.workspace.deleteMany({ where: { id: state.workspaceId } });
  const aggregateIds = [...new Set([...state.aggregateIds, ...state.users])];
  if (aggregateIds.length)
    await prisma.outboxEvent.deleteMany({
      where: { aggregateId: { in: aggregateIds } },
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
  const stranger = await register('stranger');
  await grantAuditPlan(prisma, owner.id);

  const workspace = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: `Builder Audit ${runId}`,
      slug: `builder-audit-${runId}`,
      type: 'PERSONAL',
      panelMode: 'MULTIPLE',
    },
  });
  state.workspaceId = workspace.payload.data.workspace.id;
  state.aggregateIds.push(state.workspaceId);

  const createdApplication = await request(
    'POST',
    `/az/workspaces/${state.workspaceId}/applications`,
    {
      token: owner.token,
      expected: [201],
      body: {
        name: `Sales Studio ${runId}`,
        slug: `sales-studio-${runId}`,
        panelName: 'Sales panel',
        layoutType: 'SIDEBAR',
      },
    },
  );
  const application = createdApplication.payload.data.application;
  state.applicationId = application.id;
  state.aggregateIds.push(
    application.id,
    ...application.panels.map(({ id }) => id),
  );
  assert(
    application.type === 'DASHBOARD',
    'Application type must be DASHBOARD',
  );
  assert(
    application._count.pages === 7,
    'Initial RBAC system page count must be seven',
  );
  assert(
    application.panels.length === 1 && application.panels[0].isDefault,
    'Default panel was not created',
  );
  const mainPanel = application.panels[0];

  const applications = await request(
    'GET',
    `/az/workspaces/${state.workspaceId}/applications`,
    { token: owner.token },
  );
  assert(
    applications.payload.data.applications.some(
      ({ id }) => id === application.id,
    ),
    'Application is missing from workspace list',
  );
  await request('GET', `/az/applications/${application.id}`, {
    token: stranger.token,
    expected: [404],
  });

  const secondPanelResult = await request(
    'POST',
    `/az/applications/${application.id}/panels`,
    {
      token: owner.token,
      expected: [201],
      body: {
        key: 'operations',
        name: 'Operations',
        slug: 'operations',
        layoutType: 'TOPBAR',
      },
    },
  );
  const secondPanel = secondPanelResult.payload.data.panel;
  state.aggregateIds.push(secondPanel.id);
  const updatedPanel = await request(
    'PATCH',
    `/az/applications/${application.id}/panels/${secondPanel.id}`,
    {
      token: owner.token,
      body: { name: 'Operations center', version: secondPanel.version },
    },
  );
  assert(
    updatedPanel.payload.data.panel.name === 'Operations center',
    'Panel update was not persisted',
  );
  const panels = await request(
    'GET',
    `/az/applications/${application.id}/panels`,
    { token: owner.token },
  );
  assert(panels.payload.data.panels.length === 2, 'Second panel is missing');

  let pagesResult = await request(
    'GET',
    `/az/applications/${application.id}/pages`,
    { token: owner.token },
  );
  assert(
    pagesResult.payload.data.pages.length === 14,
    'Each RBAC panel must receive seven fixed pages',
  );
  const systemPage = pagesResult.payload.data.pages.find(
    ({ isSystem }) => isSystem,
  );
  await request(
    'DELETE',
    `/az/applications/${application.id}/pages/${systemPage.id}`,
    {
      token: owner.token,
      expected: [400],
    },
  );
  const createdPage = await request(
    'POST',
    `/az/applications/${application.id}/pages`,
    {
      token: owner.token,
      expected: [201],
      body: {
        panelId: mainPanel.id,
        name: 'Orders',
        slug: 'orders',
        key: 'orders',
        type: 'DATA_TABLE',
        layout: {
          version: 1,
          grid: { columns: 12 },
        },
      },
    },
  );
  let customPage = createdPage.payload.data.page;
  state.aggregateIds.push(customPage.id);
  const updatedPage = await request(
    'PATCH',
    `/az/applications/${application.id}/pages/${customPage.id}`,
    {
      token: owner.token,
      body: {
        icon: 'shopping-cart',
        dataBindings: { modelKey: 'order' },
        version: customPage.version,
      },
    },
  );
  customPage = updatedPage.payload.data.page;
  await request(
    'GET',
    `/az/applications/${application.id}/pages/${customPage.id}`,
    { token: owner.token },
  );
  pagesResult = await request(
    'GET',
    `/az/applications/${application.id}/pages`,
    { token: owner.token },
  );
  const mainPages = pagesResult.payload.data.pages.filter(
    ({ panelId }) => panelId === mainPanel.id,
  );
  await request(
    'PUT',
    `/az/applications/${application.id}/panels/${mainPanel.id}/pages/order`,
    {
      token: owner.token,
      body: {
        pages: [...mainPages].reverse().map(({ id }, order) => ({ id, order })),
      },
    },
  );

  const customerResult = await request(
    'POST',
    `/az/applications/${application.id}/models`,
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
            searchable: true,
          },
          {
            key: 'email',
            label: 'Email',
            type: 'EMAIL',
            unique: true,
            indexed: true,
          },
        ],
      },
    },
  );
  let customer = customerResult.payload.data.model;
  state.aggregateIds.push(customer.id, ...customer.fields.map(({ id }) => id));
  assert(
    customer.fields.filter(({ isSystem }) => isSystem).length === 6,
    'System fields were not generated',
  );
  const orderResult = await request(
    'POST',
    `/az/applications/${application.id}/models`,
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
            sortable: true,
          },
        ],
      },
    },
  );
  let order = orderResult.payload.data.model;
  state.aggregateIds.push(order.id, ...order.fields.map(({ id }) => id));
  await request(
    'GET',
    `/az/applications/${application.id}/models/${customer.id}`,
    { token: owner.token },
  );
  const addedField = await request(
    'POST',
    `/az/applications/${application.id}/models/${order.id}/fields`,
    {
      token: owner.token,
      expected: [201],
      body: { key: 'status', label: 'Status', type: 'SELECT', indexed: true },
    },
  );
  let statusField = addedField.payload.data.field;
  state.aggregateIds.push(statusField.id);
  const updatedField = await request(
    'PATCH',
    `/az/applications/${application.id}/models/${order.id}/fields/${statusField.id}`,
    {
      token: owner.token,
      body: {
        label: 'Order status',
        searchable: true,
        version: statusField.version,
      },
    },
  );
  statusField = updatedField.payload.data.field;
  const refreshedOrder = await request(
    'GET',
    `/az/applications/${application.id}/models/${order.id}`,
    {
      token: owner.token,
    },
  );
  order = refreshedOrder.payload.data.model;
  const updatedModel = await request(
    'PATCH',
    `/az/applications/${application.id}/models/${order.id}`,
    {
      token: owner.token,
      body: { description: 'Customer orders', version: order.version },
    },
  );
  order = updatedModel.payload.data.model;

  const selfRelation = await request(
    'POST',
    `/az/applications/${application.id}/relations`,
    {
      token: owner.token,
      expected: [400],
      body: {
        sourceModelId: customer.id,
        targetModelId: customer.id,
        name: 'Invalid self relation',
        sourceKey: 'self_children',
        targetKey: 'self_parent',
        type: 'ONE_TO_MANY',
        onDelete: 'RESTRICT',
      },
    },
  );
  assert(
    selfRelation.payload.code === 'RELATION_SELF_REFERENCE_NOT_ALLOWED',
    'A relation must connect two different models',
    selfRelation.payload,
  );

  const relationResult = await request(
    'POST',
    `/az/applications/${application.id}/relations`,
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
        onDelete: 'RESTRICT',
      },
    },
  );
  let relation = relationResult.payload.data.relation;
  state.aggregateIds.push(relation.id);
  await request('GET', `/az/applications/${application.id}/relations`, {
    token: owner.token,
  });
  const duplicatePair = await request(
    'POST',
    `/az/applications/${application.id}/relations`,
    {
      token: owner.token,
      expected: [409],
      body: {
        sourceModelId: order.id,
        targetModelId: customer.id,
        name: 'Order customer duplicate',
        sourceKey: 'duplicate_customer',
        targetKey: 'duplicate_orders',
        type: 'ONE_TO_ONE',
        onDelete: 'RESTRICT',
      },
    },
  );
  assert(
    duplicatePair.payload.code === 'RELATION_PAIR_TAKEN',
    'The same model pair must allow only one active relation',
    duplicatePair.payload,
  );
  const updatedRelation = await request(
    'PATCH',
    `/az/applications/${application.id}/relations/${relation.id}`,
    {
      token: owner.token,
      body: {
        name: 'Customer order history',
        required: true,
        version: relation.version,
      },
    },
  );
  relation = updatedRelation.payload.data.relation;

  const fullSqlExport = await request(
    'POST',
    `/az/applications/${application.id}/schema/sql-export`,
    {
      token: owner.token,
      body: {
        scope: 'FULL_SCHEMA',
        dialect: 'POSTGRESQL',
        includeIndexes: true,
      },
    },
  );
  const fullArtifact = fullSqlExport.payload.data.artifact;
  assert(
    fullArtifact.representation === 'NORMALIZED_DDL' &&
      fullArtifact.safeToExecuteAgainstSmartWebDatabase === false,
    'Full SQL export safety metadata is invalid',
    fullArtifact,
  );
  assert(
    fullArtifact.content.includes('CREATE TABLE') &&
      fullArtifact.content.includes('FOREIGN KEY') &&
      fullArtifact.content.includes('-- SELECT'),
    'Full SQL export is missing model, relation or JOIN output',
  );
  assert(
    /^[a-f0-9]{64}$/.test(fullArtifact.checksum),
    'Full SQL export checksum is invalid',
  );

  const relationSqlExport = await request(
    'POST',
    `/az/applications/${application.id}/schema/sql-export`,
    {
      token: owner.token,
      body: {
        scope: 'RELATION',
        relationId: relation.id,
        dialect: 'POSTGRESQL',
        includeIndexes: true,
      },
    },
  );
  const relationArtifact = relationSqlExport.payload.data.artifact;
  assert(
    relationArtifact.scope?.relationId === relation.id &&
      relationArtifact.content.includes('Customer order history') &&
      relationArtifact.content.includes('-- JOIN'),
    'Relation SQL export did not preserve the selected relation contract',
    relationArtifact,
  );
  await request(
    'POST',
    `/az/applications/${application.id}/schema/sql-export`,
    {
      token: stranger.token,
      expected: [404],
      body: {
        scope: 'FULL_SCHEMA',
        dialect: 'POSTGRESQL',
        includeIndexes: true,
      },
    },
  );

  await deleteSchema(
    owner.token,
    `/az/applications/${application.id}/models/${customer.id}`,
    [409],
  );

  const validation = await request(
    'POST',
    `/az/applications/${application.id}/publish/validate`,
    {
      token: owner.token,
      expected: [201],
    },
  );
  assert(
    validation.payload.data.valid === true,
    'Valid dashboard failed publish validation',
    validation.payload.data.issues,
  );
  const draft = await request(
    'GET',
    `/az/applications/${application.id}/draft`,
    { token: owner.token },
  );
  const expectedRevision = draft.payload.data.draft.revision;
  const publishAttempts = await Promise.all([
    request('POST', `/az/applications/${application.id}/publish`, {
      token: owner.token,
      expected: [201, 409],
      body: { expectedRevision },
    }),
    request('POST', `/az/applications/${application.id}/publish`, {
      token: owner.token,
      expected: [201, 409],
      body: { expectedRevision },
    }),
  ]);
  assert(
    publishAttempts.filter(({ status }) => status === 201).length === 1,
    'Concurrent publish must have exactly one winner',
    publishAttempts.map(({ status }) => status),
  );
  assert(
    publishAttempts.filter(({ status }) => status === 409).length === 1,
    'Concurrent stale publish must be rejected',
  );
  const versions = await request(
    'GET',
    `/az/applications/${application.id}/versions`,
    { token: owner.token },
  );
  assert(
    versions.payload.data.versions.length === 1,
    'Exactly one immutable version must be published',
  );
  const publishedApplication = await request(
    'GET',
    `/az/applications/${application.id}`,
    { token: owner.token },
  );
  assert(
    publishedApplication.payload.data.application.status === 'ACTIVE',
    'Published application is not ACTIVE',
  );

  await deleteSchema(
    owner.token,
    `/az/applications/${application.id}/models/${order.id}/fields/${statusField.id}`,
  );
  await deleteSchema(
    owner.token,
    `/az/applications/${application.id}/relations/${relation.id}`,
  );
  await request(
    'DELETE',
    `/az/applications/${application.id}/pages/${customPage.id}`,
    { token: owner.token },
  );
  await deleteSchema(
    owner.token,
    `/az/applications/${application.id}/models/${order.id}`,
  );
  await deleteSchema(
    owner.token,
    `/az/applications/${application.id}/models/${customer.id}`,
  );

  const currentApplication = await request(
    'GET',
    `/az/applications/${application.id}`,
    { token: owner.token },
  );
  const currentVersion = currentApplication.payload.data.application.version;
  const applicationUpdate = await request(
    'PATCH',
    `/az/applications/${application.id}`,
    {
      token: owner.token,
      body: { name: `Sales Studio Updated ${runId}`, version: currentVersion },
    },
  );
  assert(
    applicationUpdate.payload.data.application.name.includes('Updated'),
    'Application update was not persisted',
  );
  await request('PATCH', `/az/applications/${application.id}`, {
    token: owner.token,
    expected: [409],
    body: { name: 'Stale update', version: currentVersion },
  });
  await request('DELETE', `/az/applications/${application.id}`, {
    token: owner.token,
  });
  await request('GET', `/az/applications/${application.id}`, {
    token: owner.token,
    expected: [404],
  });

  console.log(
    `\nDashboard builder API audit passed: ${checks.length}/${checks.length}`,
  );
}

try {
  await main();
} catch (error) {
  console.error(
    `\nDashboard builder API audit failed: ${error instanceof Error ? error.stack : error}`,
  );
  process.exitCode = 1;
} finally {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
}
