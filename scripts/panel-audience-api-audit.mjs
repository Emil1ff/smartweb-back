import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import {
  cleanupAuditBillingAccounts,
  grantAuditPlan,
} from './lib/platform-account-audit-fixture.mjs';

const baseUrl =
  process.env.PANEL_AUDIENCE_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api';
const runId = Date.now().toString().slice(-9);
const password = 'PanelAudienceAudit123!';
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
const state = { userIds: [], workspaceId: null, aggregateIds: [] };
let checks = 0;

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
      'x-request-id': `panel-audience-audit-${runId}`,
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
  checks += 1;
  console.log(
    `${passed ? 'PASS' : 'FAIL'} ${method.padEnd(6)} ${String(response.status).padEnd(3)} ${path}`,
  );
  assert(passed, `Unexpected HTTP status for ${method} ${path}`, payload);
  return payload;
}

async function register(label) {
  const result = await request('POST', '/az/auth/register', {
    expected: [201],
    body: {
      username: `panelaudit${label}${runId}`,
      email: `panel.audit.${label}.${runId}@example.test`,
      password,
    },
  });
  const { user, tokens } = result.data;
  state.userIds.push(user.id);
  state.aggregateIds.push(user.id, tokens.sessionId);
  return { id: user.id, token: tokens.accessToken };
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
  if (state.userIds.length) {
    await cleanupAuditBillingAccounts(prisma, state.userIds);
    await prisma.user.deleteMany({ where: { id: { in: state.userIds } } });
  }
}

async function assignRoles(ownerToken, applicationId, membership, roleIds) {
  await request(
    'PUT',
    `/az/applications/${applicationId}/members/${membership.id}/roles`,
    {
      token: ownerToken,
      body: { roleIds, version: membership.version },
    },
  );
  return { ...membership, version: membership.version + 1 };
}

async function main() {
  const owner = await register('owner');
  const admin = await register('admin');
  const resident = await register('resident');
  await grantAuditPlan(prisma, owner.id);

  const workspaceResult = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: `Panel Audience Audit ${runId}`,
      slug: `panel-audience-audit-${runId}`,
      type: 'PERSONAL',
      panelMode: 'MULTIPLE',
    },
  });
  state.workspaceId = workspaceResult.data.workspace.id;
  state.aggregateIds.push(state.workspaceId);

  const appResult = await request(
    'POST',
    `/az/workspaces/${state.workspaceId}/applications`,
    {
      token: owner.token,
      expected: [201],
      body: {
        name: `SmartLife Audit ${runId}`,
        slug: `smartlife-audit-${runId}`,
        panelName: 'SmartLife Admin',
      },
    },
  );
  const applicationId = appResult.data.application.id;
  state.aggregateIds.push(applicationId);

  const initialPanels = await request(
    'GET',
    `/az/applications/${applicationId}/panels`,
    { token: owner.token },
  );
  const adminPanel = initialPanels.data.panels[0];
  const adminRoleId = adminPanel.audienceRoles[0]?.roleId;
  assert(adminRoleId, 'Initial multi-panel audience role was not created');

  const residentPanelResult = await request(
    'POST',
    `/az/applications/${applicationId}/panels`,
    {
      token: owner.token,
      expected: [201],
      body: {
        key: 'resident',
        name: 'SmartLife Resident',
        slug: 'resident',
        layoutType: 'SIDEBAR',
      },
    },
  );
  const residentPanel = residentPanelResult.data.panel;
  const residentRoleId = residentPanel.audienceRoles[0]?.roleId;
  assert(residentRoleId, 'Resident panel audience role was not created');
  assert(
    adminRoleId !== residentRoleId,
    'Panels unexpectedly share the same dedicated role',
  );

  const [adminMembership, residentMembership] = await Promise.all([
    prisma.applicationMembership.create({
      data: { applicationId, userId: admin.id },
    }),
    prisma.applicationMembership.create({
      data: { applicationId, userId: resident.id },
    }),
  ]);
  state.aggregateIds.push(adminMembership.id, residentMembership.id);

  let currentAdminMembership = await assignRoles(
    owner.token,
    applicationId,
    adminMembership,
    [adminRoleId],
  );
  await assignRoles(owner.token, applicationId, residentMembership, [
    residentRoleId,
  ]);

  const draft = await request(
    'GET',
    `/az/applications/${applicationId}/draft`,
    { token: owner.token },
  );
  await request('POST', `/az/applications/${applicationId}/publish`, {
    token: owner.token,
    expected: [201],
    body: { expectedRevision: draft.data.draft.revision },
  });

  const adminBootstrap = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/bootstrap`,
    { token: admin.token },
  );
  assert(
    adminBootstrap.data.panels.map(({ id }) => id).join() === adminPanel.id,
    'Admin received a panel outside the admin audience',
    adminBootstrap.data.panels,
  );

  const residentBootstrap = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/bootstrap`,
    { token: resident.token },
  );
  assert(
    residentBootstrap.data.panels.map(({ id }) => id).join() ===
      residentPanel.id,
    'Resident received a panel outside the resident audience',
    residentBootstrap.data.panels,
  );

  currentAdminMembership = await assignRoles(
    owner.token,
    applicationId,
    currentAdminMembership,
    [adminRoleId, residentRoleId],
  );
  const bothBootstrap = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/bootstrap`,
    { token: admin.token },
  );
  assert(
    bothBootstrap.data.panels.length === 2,
    'A multi-role member did not receive both panels',
    bothBootstrap.data.panels,
  );

  await assignRoles(owner.token, applicationId, currentAdminMembership, []);
  const deniedBootstrap = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/bootstrap`,
    { token: admin.token },
  );
  assert(
    deniedBootstrap.data.panels.length === 0,
    'A member without panel roles received a panel',
    deniedBootstrap.data.panels,
  );

  console.log(`\nPanel audience API audit passed: ${checks}/${checks}`);
}

try {
  await main();
} catch (error) {
  console.error(
    `\nPanel audience API audit failed: ${error instanceof Error ? error.stack : error}`,
  );
  process.exitCode = 1;
} finally {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
}
