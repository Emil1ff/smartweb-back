import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { cleanupAuditBillingAccounts } from './lib/platform-account-audit-fixture.mjs';

const baseUrl =
  process.env.UI_RUNTIME_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api';
const runId = Date.now().toString().slice(-9);
const password = 'UiRuntimeAudit123!';
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
const state = { userIds: [], workspaceId: null, aggregateIds: [] };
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
      'x-request-id': `ui-runtime-audit-${runId}`,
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
  return { status: response.status, payload, headers: response.headers };
}

async function register(label) {
  const result = await request('POST', '/az/auth/register', {
    expected: [201],
    body: {
      username: `uiruntime${label}${runId}`,
      email: `ui.runtime.${label}.${runId}@example.test`,
      password,
    },
  });
  const user = result.payload.data.user;
  state.userIds.push(user.id);
  state.aggregateIds.push(user.id, result.payload.data.tokens.sessionId);
  return { id: user.id, token: result.payload.data.tokens.accessToken };
}

async function cleanup() {
  if (state.workspaceId)
    await prisma.workspace.deleteMany({ where: { id: state.workspaceId } });
  const ids = [...new Set([...state.aggregateIds, ...state.userIds])];
  if (ids.length) {
    await prisma.outboxEvent.deleteMany({
      where: { aggregateId: { in: ids } },
    });
    await prisma.auditLog.deleteMany({
      where: { userId: { in: state.userIds } },
    });
  }
  await cleanupAuditBillingAccounts(prisma, state.userIds);
  if (state.userIds.length)
    await prisma.user.deleteMany({ where: { id: { in: state.userIds } } });
}

async function main() {
  const owner = await register('owner');
  const member = await register('member');
  const outsider = await register('outsider');

  const workspace = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: `UI Runtime Audit ${runId}`,
      slug: `ui-runtime-audit-${runId}`,
      type: 'PERSONAL',
    },
  });
  state.workspaceId = workspace.payload.data.workspace.id;
  state.aggregateIds.push(state.workspaceId);

  const appResult = await request(
    'POST',
    `/az/workspaces/${state.workspaceId}/applications`,
    {
      token: owner.token,
      expected: [201],
      body: {
        name: `Restricted Dashboard ${runId}`,
        slug: `restricted-dashboard-${runId}`,
        accessMode: 'RBAC',
      },
    },
  );
  const application = appResult.payload.data.application;
  const applicationId = application.id;
  const panel = application.panels[0];
  state.aggregateIds.push(applicationId, panel.id);

  const modelResult = await request(
    'POST',
    `/az/applications/${applicationId}/models`,
    {
      token: owner.token,
      expected: [201],
      body: {
        key: 'product',
        name: 'Product',
        pluralName: 'Products',
        fields: [{ key: 'name', label: 'Name', type: 'TEXT', required: true }],
      },
    },
  );
  const model = modelResult.payload.data.model;
  state.aggregateIds.push(model.id, ...model.fields.map(({ id }) => id));

  const template = await request(
    'POST',
    `/az/applications/${applicationId}/pages/from-template`,
    {
      token: owner.token,
      expected: [201],
      body: {
        templateKey: 'crud-management',
        panelId: panel.id,
        modelId: model.id,
        name: 'Restricted products',
        slug: 'restricted-products',
      },
    },
  );
  let page = template.payload.data.page;
  state.aggregateIds.push(page.id, ...page.components.map(({ id }) => id));

  const panelUpdate = await request(
    'PATCH',
    `/az/applications/${applicationId}/panels/${panel.id}`,
    {
      token: owner.token,
      body: {
        version: panel.version,
        accessPolicy: { permissionCodes: ['product.View'], match: 'ALL' },
      },
    },
  );
  assert(
    panelUpdate.payload.data.panel.version === panel.version + 1,
    'Panel version did not advance',
  );

  const pageUpdate = await request(
    'PATCH',
    `/az/applications/${applicationId}/pages/${page.id}`,
    {
      token: owner.token,
      body: {
        version: page.version,
        accessPolicy: { permissionCodes: ['product.View'], match: 'ALL' },
      },
    },
  );
  page = pageUpdate.payload.data.page;

  const componentsResult = await request(
    'GET',
    `/az/applications/${applicationId}/pages/${page.id}/components`,
    { token: owner.token },
  );
  const components = componentsResult.payload.data.components;
  const table = components.find(({ type }) => type === 'TABLE');
  const form = components.find(({ type }) => type === 'FORM');
  assert(table && form, 'CRUD template components were not found');

  await request(
    'PATCH',
    `/az/applications/${applicationId}/pages/${page.id}/components/${table.id}`,
    {
      token: owner.token,
      body: {
        version: table.version,
        accessPolicy: { permissionCodes: ['product.View'] },
        config: {
          ...table.config,
          rowActions: [
            {
              type: 'DELETE_RECORD',
              label: 'Delete',
              accessPolicy: { permissionCodes: ['product.Delete'] },
            },
          ],
        },
      },
    },
  );
  await request(
    'PATCH',
    `/az/applications/${applicationId}/pages/${page.id}/components/${form.id}`,
    {
      token: owner.token,
      body: {
        version: form.version,
        accessPolicy: { permissionCodes: ['product.Create'] },
      },
    },
  );

  const draft = await request(
    'GET',
    `/az/applications/${applicationId}/draft`,
    {
      token: owner.token,
    },
  );
  await request('POST', `/az/applications/${applicationId}/publish`, {
    token: owner.token,
    expected: [201],
    body: { expectedRevision: draft.payload.data.draft.revision },
  });

  const membership = await prisma.applicationMembership.create({
    data: { applicationId, userId: member.id },
  });
  state.aggregateIds.push(membership.id);
  await request('GET', `/az/applications/${applicationId}/runtime/bootstrap`, {
    token: outsider.token,
    expected: [404],
  });
  const deniedBootstrap = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/bootstrap`,
    { token: member.token },
  );
  assert(
    deniedBootstrap.payload.data.panels.length === 0,
    'Restricted panel leaked without View',
  );
  await request(
    'GET',
    `/az/applications/${applicationId}/runtime/panels/${panel.slug}/pages/${page.slug}`,
    { token: member.token, expected: [404] },
  );

  const permissionsResult = await request(
    'GET',
    `/az/applications/${applicationId}/permissions`,
    {
      token: owner.token,
    },
  );
  const permissions = permissionsResult.payload.data.permissions;
  const view = permissions.find(({ code }) => code === 'product.View');
  const create = permissions.find(({ code }) => code === 'product.Create');
  assert(view && create, 'Generated model permissions were not found');
  assert(
    view.resource?.type === 'MODEL' &&
      view.resource.key === 'product' &&
      view.uiUsageStatus === 'BOUND' &&
      view.uiUsages.length === 2,
    'View permission did not expose its bound UI surfaces',
    view,
  );
  assert(
    create.uiUsageStatus === 'UNBOUND' && create.uiUsages.length === 0,
    'Unbound API permission was incorrectly reported as a UI surface',
    create,
  );

  const roleResult = await request(
    'POST',
    `/az/applications/${applicationId}/roles`,
    {
      token: owner.token,
      expected: [201],
      body: { name: 'Product viewer' },
    },
  );
  let role = roleResult.payload.data.role;
  state.aggregateIds.push(role.id);
  const roleWithPermission = await request(
    'PUT',
    `/az/applications/${applicationId}/roles/${role.id}/permissions`,
    {
      token: owner.token,
      body: { permissionIds: [view.id], version: role.version },
    },
  );
  role = roleWithPermission.payload.data.role;
  await request(
    'PUT',
    `/az/applications/${applicationId}/members/${membership.id}/roles`,
    {
      token: owner.token,
      body: { roleIds: [role.id], version: membership.version },
    },
  );

  const bootstrap = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/bootstrap`,
    {
      token: member.token,
    },
  );
  assert(
    bootstrap.payload.data.panels.length === 1,
    'Permitted panel was not returned',
  );
  assert(
    bootstrap.payload.data.access.permissionCodes.includes('product.View'),
    'Effective UI permission was not returned',
  );
  assert(
    bootstrap.headers.get('cache-control')?.includes('no-store'),
    'Runtime bootstrap must not be browser cached',
  );

  const runtimePage = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/panels/${panel.slug}/pages/${page.slug}`,
    { token: member.token },
  );
  assert(
    runtimePage.payload.data.page.components.length === 1,
    'Denied component was not filtered',
  );
  assert(
    runtimePage.payload.data.page.components[0].type === 'TABLE',
    'Wrong component survived filtering',
  );
  assert(
    runtimePage.payload.data.page.components[0].config.rowActions.length === 0,
    'Denied row action was not filtered',
  );
  assert(
    runtimePage.payload.data.records.length === 0,
    'Runtime page leaked record data',
  );

  const ownerPage = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/panels/${panel.slug}/pages/${page.slug}`,
    { token: owner.token },
  );
  assert(
    ownerPage.payload.data.page.components.length === 2,
    'Owner bypass did not expose components',
  );
  assert(
    ownerPage.payload.data.page.components.find(({ type }) => type === 'TABLE')
      .config.rowActions.length === 1,
    'Owner bypass did not expose action',
  );

  const currentPage = await request(
    'GET',
    `/az/applications/${applicationId}/pages/${page.id}`,
    {
      token: owner.token,
    },
  );
  await request('PATCH', `/az/applications/${applicationId}/pages/${page.id}`, {
    token: owner.token,
    body: {
      version: currentPage.payload.data.page.version,
      name: 'Unpublished name',
      accessPolicy: { permissionCodes: ['missing.Permission'] },
    },
  });
  const immutableRuntime = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/panels/${panel.slug}/pages/${page.slug}`,
    { token: member.token },
  );
  assert(
    immutableRuntime.payload.data.page.name === 'Restricted products',
    'Unpublished draft leaked into runtime',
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
    validation.payload.data.issues.some(
      ({ code }) => code === 'ACCESS_POLICY_PERMISSION_MISSING',
    ),
    'Publish validation did not reject missing policy permission',
  );
  const invalidDraft = await request(
    'GET',
    `/az/applications/${applicationId}/draft`,
    {
      token: owner.token,
    },
  );
  await request('POST', `/az/applications/${applicationId}/publish`, {
    token: owner.token,
    expected: [409],
    body: { expectedRevision: invalidDraft.payload.data.draft.revision },
  });

  console.log(
    `\nApplication UI runtime API audit passed: ${checks.length}/${checks.length}`,
  );
}

try {
  await main();
} catch (error) {
  console.error(
    `\nApplication UI runtime API audit failed: ${error instanceof Error ? error.stack : error}`,
  );
  process.exitCode = 1;
} finally {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
}
