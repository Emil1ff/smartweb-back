import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import {
  cleanupAuditBillingAccounts,
  grantAuditPlan,
} from './lib/platform-account-audit-fixture.mjs';

const baseUrl =
  process.env.WORKSPACE_TOPOLOGY_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api';
const runId = Date.now().toString().slice(-9);
const password = 'WorkspaceTopology123!';
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
const state = { userIds: [], workspaceIds: [], aggregateIds: [] };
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
      'x-request-id': `workspace-topology-${runId}-${Math.random().toString(36).slice(2)}`,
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
  return { status: response.status, payload };
}

async function register() {
  const { payload } = await request('POST', '/az/auth/register', {
    expected: [201],
    body: {
      username: `topologyowner${runId}`,
      email: `topology.owner.${runId}@example.test`,
      password,
    },
  });
  state.userIds.push(payload.data.user.id);
  state.aggregateIds.push(payload.data.user.id, payload.data.tokens.sessionId);
  return {
    id: payload.data.user.id,
    token: payload.data.tokens.accessToken,
  };
}

async function createWorkspace(token, suffix, panelMode) {
  const { payload } = await request('POST', '/az/workspaces', {
    token,
    expected: [201],
    body: {
      name: `Topology ${suffix} ${runId}`,
      slug: `topology-${suffix}-${runId}`,
      type: 'COMPANY',
      panelMode,
    },
  });
  const workspace = payload.data.workspace;
  state.workspaceIds.push(workspace.id);
  state.aggregateIds.push(workspace.id);
  assert(
    workspace.panelMode === panelMode,
    'Workspace did not persist its panel topology',
    workspace,
  );
  return workspace;
}

async function cleanup() {
  if (state.workspaceIds.length)
    await prisma.workspace.deleteMany({
      where: { id: { in: state.workspaceIds } },
    });
  const aggregateIds = [...new Set(state.aggregateIds)];
  if (aggregateIds.length)
    await prisma.outboxEvent.deleteMany({
      where: { aggregateId: { in: aggregateIds } },
    });
  if (state.userIds.length) {
    await prisma.auditLog.deleteMany({
      where: { userId: { in: state.userIds } },
    });
    await cleanupAuditBillingAccounts(prisma, state.userIds);
    await prisma.user.deleteMany({ where: { id: { in: state.userIds } } });
  }
}

async function main() {
  const owner = await register();
  await grantAuditPlan(prisma, owner.id);
  const multiWorkspace = await createWorkspace(
    owner.token,
    'multi',
    'MULTIPLE',
  );

  const concurrentCreates = await Promise.all([
    request('POST', `/az/workspaces/${multiWorkspace.id}/applications`, {
      token: owner.token,
      expected: [201, 409],
      body: {
        name: `SmartLife A ${runId}`,
        slug: `smartlife-a-${runId}`,
        panelName: 'Admin',
      },
    }),
    request('POST', `/az/workspaces/${multiWorkspace.id}/applications`, {
      token: owner.token,
      expected: [201, 409],
      body: {
        name: `SmartLife B ${runId}`,
        slug: `smartlife-b-${runId}`,
        panelName: 'Admin',
      },
    }),
  ]);
  assert(
    concurrentCreates.filter(({ status }) => status === 201).length === 1 &&
      concurrentCreates.filter(({ status }) => status === 409).length === 1,
    'Concurrent application bootstrap did not produce one canonical winner',
    concurrentCreates.map(({ status, payload }) => ({
      status,
      code: payload?.code,
    })),
  );
  const application = concurrentCreates.find(({ status }) => status === 201)
    .payload.data.application;
  state.aggregateIds.push(application.id);
  assert(
    application.isCanonical === true &&
      application.panelMode === 'MULTIPLE' &&
      application.accessMode === 'RBAC',
    'Canonical application did not inherit MULTIPLE/RBAC topology',
    application,
  );
  assert(
    application.panels.length === 1 &&
      application.panels[0].audienceRoles?.length === 1,
    'Initial panel and its audience role were not bootstrapped atomically',
    application.panels,
  );

  const { payload: list } = await request(
    'GET',
    `/az/workspaces/${multiWorkspace.id}/applications`,
    { token: owner.token },
  );
  assert(
    list.data.canonicalApplicationId === application.id &&
      list.data.legacyApplicationCount === 0 &&
      list.data.applications.length === 1,
    'Workspace application list did not identify one canonical aggregate',
    list.data,
  );

  const { payload: duplicate } = await request(
    'POST',
    `/az/workspaces/${multiWorkspace.id}/applications`,
    {
      token: owner.token,
      expected: [409],
      body: {
        name: `Wrong Resident App ${runId}`,
        slug: `wrong-resident-${runId}`,
      },
    },
  );
  assert(
    duplicate.code === 'WORKSPACE_DASHBOARD_EXISTS',
    'A second dashboard application was not rejected with the topology code',
    duplicate,
  );

  const { payload: residentResult } = await request(
    'POST',
    `/az/applications/${application.id}/panels`,
    {
      token: owner.token,
      expected: [201],
      body: {
        key: 'resident',
        name: 'Resident',
        slug: 'resident',
        layoutType: 'SIDEBAR',
      },
    },
  );
  assert(
    residentResult.data.panel.applicationId === application.id &&
      residentResult.data.panel.audienceRoles.length === 1,
    'Resident was not created as a related panel in the canonical application',
    residentResult.data.panel,
  );
  const canonicalCount = await prisma.application.count({
    where: {
      workspaceId: multiWorkspace.id,
      type: 'DASHBOARD',
      isCanonical: true,
      deletedAt: null,
    },
  });
  assert(
    canonicalCount === 1,
    'Database canonical dashboard invariant is broken',
    { canonicalCount },
  );

  const mismatchWorkspace = await createWorkspace(
    owner.token,
    'mismatch',
    'MULTIPLE',
  );
  const { payload: mismatch } = await request(
    'POST',
    `/az/workspaces/${mismatchWorkspace.id}/applications`,
    {
      token: owner.token,
      expected: [400],
      body: {
        name: `Mismatch ${runId}`,
        slug: `mismatch-${runId}`,
        panelMode: 'SINGLE',
      },
    },
  );
  assert(
    mismatch.code === 'WORKSPACE_PANEL_MODE_MISMATCH',
    'Per-application panel mode override was not rejected',
    mismatch,
  );

  const singleWorkspace = await createWorkspace(
    owner.token,
    'single',
    'SINGLE',
  );
  const { payload: singleResult } = await request(
    'POST',
    `/az/workspaces/${singleWorkspace.id}/applications`,
    {
      token: owner.token,
      expected: [201],
      body: {
        name: `Single ${runId}`,
        slug: `single-${runId}`,
        panelName: 'Admin',
      },
    },
  );
  const single = singleResult.data.application;
  state.aggregateIds.push(single.id);
  assert(
    single.panelMode === 'SINGLE' &&
      single.accessMode === 'SIMPLE' &&
      single.panels.length === 1,
    'Single workspace did not bootstrap exactly one SIMPLE admin panel',
    single,
  );
  await request('POST', `/az/applications/${single.id}/panels`, {
    token: owner.token,
    expected: [400],
    body: {
      key: 'resident',
      name: 'Resident',
      slug: 'resident',
      layoutType: 'SIDEBAR',
    },
  });

  const roguePanel = await prisma.applicationPanel.create({
    data: {
      applicationId: single.id,
      key: 'rogue',
      name: 'Rogue',
      slug: 'rogue',
      layoutType: 'SIDEBAR',
      order: 999,
    },
  });
  const { payload: validation } = await request(
    'POST',
    `/az/applications/${single.id}/publish/validate`,
    { token: owner.token, expected: [201] },
  );
  assert(
    validation.data.valid === false &&
      validation.data.issues.some(
        ({ code }) => code === 'SINGLE_PANEL_COUNT_INVALID',
      ),
    'Publish compiler did not reject an invalid single-panel topology',
    validation.data,
  );
  await prisma.applicationPanel.delete({ where: { id: roguePanel.id } });

  await request('DELETE', `/az/applications/${single.id}`, {
    token: owner.token,
  });
  const { payload: replacement } = await request(
    'POST',
    `/az/workspaces/${singleWorkspace.id}/applications`,
    {
      token: owner.token,
      expected: [201],
      body: {
        name: `Single Replacement ${runId}`,
        slug: `single-replacement-${runId}`,
        panelName: 'Admin',
      },
    },
  );
  assert(
    replacement.data.application.isCanonical === true,
    'Deleted canonical dashboard could not be safely replaced',
    replacement.data.application,
  );
  state.aggregateIds.push(replacement.data.application.id);

  const { payload: personalResult } = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: `Personal topology ${runId}`,
      slug: `personal-topology-${runId}`,
      type: 'PERSONAL',
      panelMode: 'SINGLE',
    },
  });
  state.workspaceIds.push(personalResult.data.workspace.id);
  state.aggregateIds.push(personalResult.data.workspace.id);
  const { payload: secondPersonal } = await request(
    'POST',
    '/az/workspaces',
    {
      token: owner.token,
      expected: [201],
      body: {
        name: `Second personal topology ${runId}`,
        type: 'PERSONAL',
        panelMode: 'MULTIPLE',
      },
    },
  );
  state.workspaceIds.push(secondPersonal.data.workspace.id);
  state.aggregateIds.push(secondPersonal.data.workspace.id);
  assert(
    secondPersonal.data.workspace.id !== personalResult.data.workspace.id &&
      secondPersonal.data.workspace.panelMode === 'MULTIPLE' &&
      personalResult.data.workspace.panelMode === 'SINGLE',
    'Independent personal workspaces did not preserve their own immutable topology',
    {
      first: personalResult.data.workspace,
      second: secondPersonal.data.workspace,
    },
  );

  console.log(`\nWorkspace topology API audit passed: ${checks}/${checks}`);
}

try {
  await main();
} catch (error) {
  console.error(
    `\nWorkspace topology API audit failed: ${error instanceof Error ? error.stack : error}`,
  );
  process.exitCode = 1;
} finally {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
}
