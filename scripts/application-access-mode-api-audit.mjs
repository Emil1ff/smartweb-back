import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { cleanupAuditBillingAccounts } from './lib/platform-account-audit-fixture.mjs';

const baseUrl =
  process.env.ACCESS_MODE_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api';
const runId = Date.now().toString().slice(-9);
const password = 'AccessModeAudit123!';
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
      'x-request-id': `access-mode-audit-${runId}`,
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
      username: `accessmode${label}${runId}`,
      email: `access.mode.${label}.${runId}@example.test`,
      password,
    },
  });
  const user = result.payload.data.user;
  state.userIds.push(user.id);
  state.aggregateIds.push(user.id, result.payload.data.tokens.sessionId);
  return { id: user.id, token: result.payload.data.tokens.accessToken };
}

async function preview(token, applicationId, targetMode, expected = [200]) {
  return request(
    'POST',
    `/az/applications/${applicationId}/access-mode/preview`,
    {
      token,
      expected,
      body: { targetMode },
    },
  );
}

async function change(
  token,
  applicationId,
  previewResult,
  confirmation,
  expected = [200],
) {
  const data = previewResult.payload.data;
  return request('POST', `/az/applications/${applicationId}/access-mode`, {
    token,
    expected,
    body: {
      targetMode: data.impact.targetMode,
      expectedVersion: data.impact.applicationVersion,
      impactToken: data.impactToken,
      confirmation,
    },
  });
}

async function publish(token, applicationId) {
  const draft = await request(
    'GET',
    `/az/applications/${applicationId}/draft`,
    { token },
  );
  return request('POST', `/az/applications/${applicationId}/publish`, {
    token,
    expected: [201],
    body: { expectedRevision: draft.payload.data.draft.revision },
  });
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
  const workspaceResult = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: `Access Mode Audit ${runId}`,
      slug: `access-mode-audit-${runId}`,
      type: 'PERSONAL',
    },
  });
  state.workspaceId = workspaceResult.payload.data.workspace.id;
  state.aggregateIds.push(state.workspaceId);
  const appResult = await request(
    'POST',
    `/az/workspaces/${state.workspaceId}/applications`,
    {
      token: owner.token,
      expected: [201],
      body: {
        name: `Migration Dashboard ${runId}`,
        slug: `migration-dashboard-${runId}`,
        accessMode: 'SIMPLE',
      },
    },
  );
  const application = appResult.payload.data.application;
  const applicationId = application.id;
  let panel = application.panels[0];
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
  const membership = await prisma.applicationMembership.create({
    data: { applicationId, userId: member.id },
  });
  state.aggregateIds.push(membership.id);

  const current = await prisma.application.findUniqueOrThrow({
    where: { id: applicationId },
  });
  await request('PATCH', `/az/applications/${applicationId}`, {
    token: owner.token,
    expected: [400],
    body: { version: current.version, accessMode: 'RBAC' },
  });
  await preview(outsider.token, applicationId, 'RBAC', [404]);

  const enablePreview = await preview(owner.token, applicationId, 'RBAC');
  const initialImpact = enablePreview.payload.data.impact;
  assert(initialImpact.currentMode === 'SIMPLE', 'Initial mode must be SIMPLE');
  assert(
    initialImpact.permissionsToCreate === 6,
    'Five model permissions must be generated',
  );
  assert(
    initialImpact.systemRolesToCreate === 2,
    'Owner and default system roles must be generated',
  );
  assert(
    initialImpact.membershipsToAssignDefaultRole === 1,
    'Active user membership must receive the default role',
  );
  await request('POST', `/az/applications/${applicationId}/access-mode`, {
    token: owner.token,
    expected: [409],
    body: {
      targetMode: 'RBAC',
      expectedVersion: initialImpact.applicationVersion,
      impactToken: '0'.repeat(64),
      confirmation: 'ENABLE_RBAC',
    },
  });
  await change(
    owner.token,
    applicationId,
    enablePreview,
    'WRONG_CONFIRMATION',
    [409],
  );
  const enabled = await change(
    owner.token,
    applicationId,
    enablePreview,
    'ENABLE_RBAC',
  );
  assert(
    enabled.payload.data.accessMode === 'RBAC',
    'RBAC migration did not complete',
  );
  assert(
    enabled.payload.data.bootstrap.permissionsCreated === 6,
    'Permission bootstrap count is wrong',
  );
  assert(
    enabled.payload.data.bootstrap.rolesCreated === 2,
    'Role bootstrap count is wrong',
  );
  assert(
    enabled.payload.data.bootstrap.assignmentsCreated === 1,
    'Assignment bootstrap count is wrong',
  );
  assert(
    enabled.payload.data.bootstrap.systemPages.created === 2,
    'RBAC management pages were not created',
    enabled.payload.data.bootstrap.systemPages,
  );

  const access = await request(
    'GET',
    `/az/applications/${applicationId}/access/me`,
    {
      token: member.token,
    },
  );
  assert(
    access.payload.data.roles.some(({ isDefault }) => isDefault),
    'Member did not receive the default application role',
  );
  const permissions = await request(
    'GET',
    `/az/applications/${applicationId}/permissions`,
    {
      token: owner.token,
    },
  );
  assert(
    permissions.payload.data.permissions.length === 6 &&
      permissions.payload.data.permissions.some(
        ({ code }) => code === 'system.audit.View',
      ),
    'RBAC permission catalog is incomplete',
  );

  const panelResult = await request(
    'GET',
    `/az/applications/${applicationId}/panels`,
    {
      token: owner.token,
    },
  );
  panel = panelResult.payload.data.panels[0];
  await request(
    'PATCH',
    `/az/applications/${applicationId}/panels/${panel.id}`,
    {
      token: owner.token,
      body: {
        version: panel.version,
        accessPolicy: { permissionCodes: ['product.View'] },
      },
    },
  );
  await publish(owner.token, applicationId);
  const restrictedPanel = await request(
    'GET',
    `/az/applications/${applicationId}/panels`,
    {
      token: owner.token,
    },
  );
  panel = restrictedPanel.payload.data.panels[0];
  await request(
    'PATCH',
    `/az/applications/${applicationId}/panels/${panel.id}`,
    {
      token: owner.token,
      body: { version: panel.version, accessPolicy: {} },
    },
  );

  const blockedPreview = await preview(owner.token, applicationId, 'SIMPLE');
  assert(
    blockedPreview.payload.data.impact.blockers.some(
      ({ code }) => code === 'RBAC_UI_POLICIES_ACTIVE',
    ),
    'Published RBAC UI policy must block SIMPLE migration',
  );
  assert(
    blockedPreview.payload.data.impact.permissionPolicyPaths.some((path) =>
      path.startsWith('published.'),
    ),
    'Published policy path was not reported',
  );
  await change(
    owner.token,
    applicationId,
    blockedPreview,
    'ENABLE_SIMPLE',
    [409],
  );

  await publish(owner.token, applicationId);
  const disablePreview = await preview(owner.token, applicationId, 'SIMPLE');
  assert(
    disablePreview.payload.data.impact.blockers.length === 0,
    'Clean publish must unblock SIMPLE',
  );
  const retainedBefore =
    disablePreview.payload.data.impact.retainedRbacConfiguration;
  const disabled = await change(
    owner.token,
    applicationId,
    disablePreview,
    'ENABLE_SIMPLE',
  );
  assert(
    disabled.payload.data.accessMode === 'SIMPLE',
    'SIMPLE migration did not complete',
  );
  assert(
    disabled.payload.data.bootstrap.systemPages.removed === 2,
    'RBAC management pages were not removed from SIMPLE navigation',
    disabled.payload.data.bootstrap.systemPages,
  );

  const retainedAfter = {
    permissions: await prisma.applicationPermission.count({
      where: { applicationId },
    }),
    roles: await prisma.applicationRole.count({ where: { applicationId } }),
    assignments: await prisma.applicationRoleAssignment.count({
      where: { membership: { applicationId } },
    }),
  };
  assert(
    retainedAfter.permissions === retainedBefore.permissions &&
      retainedAfter.roles === retainedBefore.roles &&
      retainedAfter.assignments === retainedBefore.assignments,
    'RBAC configuration must be retained in SIMPLE mode',
    { retainedBefore, retainedAfter },
  );
  await request('GET', `/az/applications/${applicationId}/roles`, {
    token: owner.token,
    expected: [409],
  });

  const reenablePreview = await preview(owner.token, applicationId, 'RBAC');
  assert(
    reenablePreview.payload.data.impact.permissionsToCreate === 0,
    'Permissions would duplicate',
  );
  assert(
    reenablePreview.payload.data.impact.systemRolesToCreate === 0,
    'Roles would duplicate',
  );
  assert(
    reenablePreview.payload.data.impact.membershipsToAssignDefaultRole === 0,
    'Existing assignment would duplicate',
  );
  const reenabled = await change(
    owner.token,
    applicationId,
    reenablePreview,
    'ENABLE_RBAC',
  );
  assert(
    reenabled.payload.data.bootstrap.permissionsCreated === 0 &&
      reenabled.payload.data.bootstrap.rolesCreated === 0 &&
      reenabled.payload.data.bootstrap.assignmentsCreated === 0,
    'RBAC re-enable must be idempotent',
  );
  assert(
    reenabled.payload.data.bootstrap.systemPages.restored === 2 &&
      reenabled.payload.data.bootstrap.systemPages.created === 0,
    'RBAC management pages must be restored without duplication',
    reenabled.payload.data.bootstrap.systemPages,
  );

  const events = await prisma.outboxEvent.count({
    where: {
      aggregateId: applicationId,
      eventType: 'application.access-mode.changed.v1',
    },
  });
  const audits = await prisma.auditLog.count({
    where: {
      resourceId: applicationId,
      action: 'APPLICATION_ACCESS_MODE_CHANGED',
      userId: owner.id,
    },
  });
  assert(
    events === 3 && audits === 3,
    'Every successful migration needs audit and outbox events',
    {
      events,
      audits,
    },
  );

  console.log(
    `\nApplication access-mode API audit passed: ${checks.length}/${checks.length}`,
  );
}

try {
  await main();
} catch (error) {
  console.error(
    `\nApplication access-mode API audit failed: ${error instanceof Error ? error.stack : error}`,
  );
  process.exitCode = 1;
} finally {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
}
