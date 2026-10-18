import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { cleanupAuditBillingAccounts } from './lib/platform-account-audit-fixture.mjs';

const baseUrl =
  process.env.COMPONENT_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api';
const runId = Date.now().toString().slice(-9);
const password = 'ComponentAudit123!';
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
      'x-request-id': `component-audit-${runId}`,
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
  const result = await request('POST', '/az/auth/register', {
    expected: [201],
    body: {
      username: `component${label}${runId}`,
      email: `component.${label}.${runId}@example.test`,
      password,
    },
  });
  const user = result.payload.data.user;
  state.users.push(user.id);
  state.aggregateIds.push(user.id, result.payload.data.tokens.sessionId);
  return { id: user.id, token: result.payload.data.tokens.accessToken };
}

async function cleanup() {
  if (state.workspaceId)
    await prisma.workspace.deleteMany({ where: { id: state.workspaceId } });
  const ids = [...new Set([...state.aggregateIds, ...state.users])];
  if (ids.length) {
    await prisma.outboxEvent.deleteMany({
      where: { aggregateId: { in: ids } },
    });
    await prisma.auditLog.deleteMany({
      where: { userId: { in: state.users } },
    });
  }
  await cleanupAuditBillingAccounts(prisma, state.users);
  if (state.users.length)
    await prisma.user.deleteMany({ where: { id: { in: state.users } } });
}

const grid = (y, height = 3) => ({
  desktop: { x: 0, y, width: 12, height },
  tablet: { x: 0, y, width: 12, height },
  mobile: { x: 0, y, width: 12, height },
});

async function main() {
  const owner = await register('owner');
  const outsider = await register('outsider');
  const workspace = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: `Component Audit ${runId}`,
      slug: `component-audit-${runId}`,
      type: 'PERSONAL',
    },
  });
  state.workspaceId = workspace.payload.data.workspace.id;
  state.aggregateIds.push(state.workspaceId);
  const app = await request(
    'POST',
    `/az/workspaces/${state.workspaceId}/applications`,
    {
      token: owner.token,
      expected: [201],
      body: {
        name: `Component Studio ${runId}`,
        slug: `component-studio-${runId}`,
      },
    },
  );
  const applicationId = app.payload.data.application.id;
  const panelId = app.payload.data.application.panels[0].id;
  state.aggregateIds.push(applicationId, panelId);
  const pageResult = await request(
    'POST',
    `/az/applications/${applicationId}/pages`,
    {
      token: owner.token,
      expected: [201],
      body: { panelId, name: 'Orders', key: 'orders', slug: 'orders' },
    },
  );
  const pageId = pageResult.payload.data.page.id;
  state.aggregateIds.push(pageId);
  const modelResult = await request(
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
            key: 'email',
            label: 'Email',
            type: 'EMAIL',
            required: true,
            searchable: true,
          },
          {
            key: 'total',
            label: 'Total',
            type: 'CURRENCY',
            indexed: true,
            sortable: true,
          },
          {
            key: 'status',
            label: 'Status',
            type: 'SELECT',
            indexed: true,
            validation: { options: ['new', 'paid'] },
          },
        ],
      },
    },
  );
  const model = modelResult.payload.data.model;
  const emailField = model.fields.find(({ key }) => key === 'email');
  state.aggregateIds.push(model.id, ...model.fields.map(({ id }) => id));

  const registry = await request(
    'GET',
    `/az/applications/${applicationId}/component-registry`,
    { token: owner.token },
  );
  const registryTypes = new Set(
    registry.payload.data.components.map(({ type }) => type),
  );
  for (const requiredType of ['TABLE', 'FORM', 'DETAIL', 'STATISTIC']) {
    assert(
      registryTypes.has(requiredType),
      `Registry must expose the ${requiredType} runtime component`,
    );
  }
  await request(
    'GET',
    `/az/applications/${applicationId}/pages/${pageId}/components`,
    {
      token: outsider.token,
      expected: [404],
    },
  );

  const tableResult = await request(
    'POST',
    `/az/applications/${applicationId}/pages/${pageId}/components`,
    {
      token: owner.token,
      expected: [201],
      body: {
        key: 'orders_table',
        type: 'TABLE',
        grid: grid(0, 4),
        config: { title: 'Orders', pageSize: 25, showSearch: true },
        binding: {
          modelId: model.id,
          columns: ['email', 'total', 'status'],
          filters: [
            { field: 'status', operator: 'IN', value: ['new', 'paid'] },
          ],
          sort: { field: 'total', direction: 'DESC' },
        },
      },
    },
  );
  const table = tableResult.payload.data.component;
  state.aggregateIds.push(table.id);

  await request(
    'POST',
    `/az/applications/${applicationId}/pages/${pageId}/components`,
    {
      token: owner.token,
      expected: [400],
      body: {
        type: 'FORM',
        grid: grid(4),
        binding: { modelId: model.id, mode: 'CREATE', fields: ['total'] },
      },
    },
  );
  const formResult = await request(
    'POST',
    `/az/applications/${applicationId}/pages/${pageId}/components`,
    {
      token: owner.token,
      expected: [201],
      body: {
        key: 'order_form',
        type: 'FORM',
        grid: grid(4),
        config: { title: 'New order', submitLabel: 'Create' },
        binding: {
          modelId: model.id,
          mode: 'CREATE',
          fields: ['email', 'total', 'status'],
        },
      },
    },
  );
  const form = formResult.payload.data.component;
  state.aggregateIds.push(form.id);

  await request(
    'POST',
    `/az/applications/${applicationId}/pages/${pageId}/components`,
    {
      token: owner.token,
      expected: [400],
      body: {
        type: 'DETAIL',
        grid: grid(4),
        binding: {
          modelId: model.id,
          fields: ['email', 'total'],
          recordParam: 'recordId',
        },
      },
    },
  );
  const detailResult = await request(
    'POST',
    `/az/applications/${applicationId}/pages/${pageId}/components`,
    {
      token: owner.token,
      expected: [201],
      body: {
        key: 'order_detail',
        type: 'DETAIL',
        grid: grid(7),
        binding: {
          modelId: model.id,
          fields: ['email', 'total'],
          recordParam: 'recordId',
        },
      },
    },
  );
  const detail = detailResult.payload.data.component;
  state.aggregateIds.push(detail.id);

  await request(
    'POST',
    `/az/applications/${applicationId}/pages/${pageId}/components`,
    {
      token: owner.token,
      expected: [400],
      body: {
        type: 'STATISTIC',
        grid: grid(10, 2),
        binding: { modelId: model.id, aggregation: 'SUM', field: 'email' },
      },
    },
  );
  const statisticResult = await request(
    'POST',
    `/az/applications/${applicationId}/pages/${pageId}/components`,
    {
      token: owner.token,
      expected: [201],
      body: {
        key: 'revenue_stat',
        type: 'STATISTIC',
        grid: grid(10, 2),
        config: { label: 'Revenue', format: 'currency' },
        binding: {
          modelId: model.id,
          aggregation: 'SUM',
          field: 'total',
          filters: [],
        },
      },
    },
  );
  const statistic = statisticResult.payload.data.component;
  state.aggregateIds.push(statistic.id);

  await request(
    'PATCH',
    `/az/applications/${applicationId}/pages/${pageId}/components/${table.id}`,
    {
      token: owner.token,
      expected: [400],
      body: {
        version: table.version,
        config: {
          rowActions: [{ type: 'NAVIGATE', targetPageId: randomUUID() }],
        },
      },
    },
  );
  const updatedTableResult = await request(
    'PATCH',
    `/az/applications/${applicationId}/pages/${pageId}/components/${table.id}`,
    {
      token: owner.token,
      body: {
        version: table.version,
        config: { title: 'All orders', pageSize: 50 },
      },
    },
  );
  const updatedTable = updatedTableResult.payload.data.component;
  await request(
    'PATCH',
    `/az/applications/${applicationId}/pages/${pageId}/components/${table.id}`,
    {
      token: owner.token,
      expected: [409],
      body: { version: table.version, config: { title: 'Stale' } },
    },
  );

  const page = await request(
    'GET',
    `/az/applications/${applicationId}/pages/${pageId}`,
    { token: owner.token },
  );
  assert(
    page.payload.data.page.components.length === 4,
    'Page detail did not include its components',
  );
  await deleteSchema(
    owner.token,
    `/az/applications/${applicationId}/models/${model.id}/fields/${emailField.id}`,
    [409],
  );
  await deleteSchema(
    owner.token,
    `/az/applications/${applicationId}/models/${model.id}`,
    [409],
  );

  const currentComponents = page.payload.data.page.components.map(
    (component) =>
      component.id === updatedTable.id ? updatedTable : component,
  );
  await request(
    'PUT',
    `/az/applications/${applicationId}/pages/${pageId}/components/layout`,
    {
      token: owner.token,
      expected: [400],
      body: {
        components: currentComponents.map((component, index) => ({
          id: component.id,
          version: component.version,
          order: index,
          grid: grid(0, component.type === 'STATISTIC' ? 2 : 3),
        })),
      },
    },
  );
  const layoutResult = await request(
    'PUT',
    `/az/applications/${applicationId}/pages/${pageId}/components/layout`,
    {
      token: owner.token,
      body: {
        components: currentComponents.map((component, index) => ({
          id: component.id,
          version: component.version,
          order: index,
          grid: grid(index * 4, component.type === 'STATISTIC' ? 2 : 3),
        })),
      },
    },
  );
  let laidOut = layoutResult.payload.data.components;
  assert(laidOut.length === 4, 'Layout response did not return all components');

  const concurrentLayouts = await Promise.all(
    [4, 5].map((gap) =>
      request(
        'PUT',
        `/az/applications/${applicationId}/pages/${pageId}/components/layout`,
        {
          token: owner.token,
          expected: [200, 409],
          body: {
            components: laidOut.map((component, index) => ({
              id: component.id,
              version: component.version,
              order: index,
              grid: grid(index * gap, component.type === 'STATISTIC' ? 2 : 3),
            })),
          },
        },
      ),
    ),
  );
  assert(
    concurrentLayouts.filter(({ status }) => status === 200).length === 1 &&
      concurrentLayouts.filter(({ status }) => status === 409).length === 1,
    'Concurrent layout writes did not produce exactly one winner',
  );
  laidOut = concurrentLayouts.find(({ status }) => status === 200).payload.data
    .components;

  await prisma.dataField.update({
    where: { id: emailField.id },
    data: { isDeprecated: true },
  });
  const brokenValidation = await request(
    'POST',
    `/az/applications/${applicationId}/publish/validate`,
    {
      token: owner.token,
      expected: [201],
    },
  );
  assert(
    brokenValidation.payload.data.valid === false &&
      brokenValidation.payload.data.issues.some(
        ({ code }) => code === 'COMPONENT_FIELD_MISSING',
      ),
    'Publish compiler did not reject a stale field binding',
  );
  await prisma.dataField.update({
    where: { id: emailField.id },
    data: { isDeprecated: false },
  });

  const draft = await request(
    'GET',
    `/az/applications/${applicationId}/draft`,
    { token: owner.token },
  );
  const validation = await request(
    'POST',
    `/az/applications/${applicationId}/publish/validate`,
    {
      token: owner.token,
      expected: [201],
    },
  );
  assert(
    validation.payload.data.valid === true,
    'Valid component page failed publish validation',
    validation.payload,
  );
  await request('POST', `/az/applications/${applicationId}/publish`, {
    token: owner.token,
    expected: [201],
    body: { expectedRevision: draft.payload.data.draft.revision },
  });

  for (const [index, total] of [10, 20].entries()) {
    const record = await request(
      'POST',
      `/az/applications/${applicationId}/data/order`,
      {
        token: owner.token,
        expected: [201],
        body: {
          data: {
            email: `order-${index}.${runId}@example.test`,
            total,
            status: 'paid',
          },
        },
      },
    );
    state.aggregateIds.push(record.payload.data.record.id);
  }
  const aggregate = await request(
    'POST',
    `/az/applications/${applicationId}/data/order/aggregate`,
    {
      token: owner.token,
      body: {
        aggregation: 'SUM',
        field: 'total',
        filters: [{ field: 'status', operator: 'EQ', value: 'paid' }],
      },
    },
  );
  assert(
    aggregate.payload.data.value === '30',
    'Statistic aggregate returned an invalid value',
  );

  for (const component of laidOut) {
    await request(
      'DELETE',
      `/az/applications/${applicationId}/pages/${pageId}/components/${component.id}?version=${component.version}`,
      { token: owner.token },
    );
  }
  await deleteSchema(
    owner.token,
    `/az/applications/${applicationId}/models/${model.id}`,
    [409],
  );

  console.log(
    `\nBuilder components API audit passed: ${checks.length}/${checks.length}`,
  );
}

try {
  await main();
} catch (error) {
  console.error(
    `\nBuilder components API audit failed: ${error instanceof Error ? error.stack : error}`,
  );
  process.exitCode = 1;
} finally {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
}
