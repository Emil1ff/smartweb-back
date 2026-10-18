import 'dotenv/config';
import { createHash } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import {
  cleanupAuditBillingAccounts,
  grantAuditPlan,
} from './lib/platform-account-audit-fixture.mjs';

const baseUrl =
  process.env.PUBLIC_REGISTRATION_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api';
const runId = Date.now().toString().slice(-9);
const password = 'PublicRegistration123!';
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
      'x-request-id': `public-registration-audit-${runId}`,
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

async function platformRegister(label) {
  const response = await request('POST', '/az/auth/register', {
    expected: [201],
    body: {
      username: `public${label}${runId}`,
      email: `public.${label}.${runId}@example.test`,
      password,
    },
  });
  const { user, tokens } = response.payload.data;
  state.userIds.push(user.id);
  state.aggregateIds.push(user.id, tokens.sessionId);
  return { ...user, token: tokens.accessToken };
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
  if (state.userIds.length) {
    await cleanupAuditBillingAccounts(prisma, state.userIds);
    await prisma.user.deleteMany({ where: { id: { in: state.userIds } } });
  }
}

async function main() {
  const owner = await platformRegister('owner');
  const existing = await platformRegister('existing');
  await grantAuditPlan(prisma, owner.id);
  await prisma.user.update({
    where: { id: existing.id },
    data: { emailVerified: true },
  });

  const workspaceResult = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: `Public Registration Audit ${runId}`,
      slug: `public-registration-audit-${runId}`,
      type: 'PERSONAL',
      panelMode: 'MULTIPLE',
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
        name: `Public App ${runId}`,
        slug: `public-app-${runId}`,
        accessMode: 'RBAC',
        registrationMode: 'CLOSED',
      },
    },
  );
  const application = appResult.payload.data.application;
  const applicationId = application.id;
  state.aggregateIds.push(applicationId);

  const initialPanels = await request(
    'GET',
    `/az/applications/${applicationId}/panels`,
    { token: owner.token },
  );
  const adminPanel = initialPanels.payload.data.panels[0];
  const adminRoleId = adminPanel.audienceRoles[0]?.roleId;
  assert(adminRoleId, 'Initial admin panel audience role was not created');

  const publicPanelResult = await request(
    'POST',
    `/az/applications/${applicationId}/panels`,
    {
      token: owner.token,
      expected: [201],
      body: {
        key: 'public_members',
        name: 'Public Members',
        slug: 'public-members',
        layoutType: 'SIDEBAR',
      },
    },
  );
  const publicPanel = publicPanelResult.payload.data.panel;
  const publicRoleId = publicPanel.audienceRoles[0]?.roleId;
  assert(publicRoleId, 'Public panel audience role was not created');
  assert(
    publicRoleId !== adminRoleId,
    'Public registration role must not reuse the admin panel role',
  );
  await publish(owner.token, applicationId);

  await request('GET', `/az/applications/${applicationId}/registration`, {
    expected: [404],
  });
  await request('POST', `/az/applications/${applicationId}/registration/join`, {
    token: existing.token,
    expected: [404],
  });

  const current = await prisma.application.findUniqueOrThrow({
    where: { id: applicationId },
    select: { version: true },
  });
  await request('PATCH', `/az/applications/${applicationId}/registration`, {
    token: owner.token,
    body: {
      registrationMode: 'PUBLIC',
      audienceRoleId: publicRoleId,
      version: current.version,
    },
  });
  const publicInfo = await request(
    'GET',
    `/az/applications/${applicationId}/registration`,
  );
  assert(
    publicInfo.payload.data.application.audienceRoleId === publicRoleId,
    'Public registration did not expose the configured audience role',
  );

  const registration = await request(
    'POST',
    `/az/applications/${applicationId}/registration`,
    {
      expected: [201],
      body: {
        username: `publicnew${runId}`,
        email: `public.new.${runId}@example.test`,
        password,
      },
    },
  );
  const newUser = registration.payload.data.user;
  const newTokens = registration.payload.data.tokens;
  state.userIds.push(newUser.id);
  state.aggregateIds.push(
    newUser.id,
    newTokens.sessionId,
    registration.payload.data.membership.id,
  );
  assert(
    registration.payload.data.membership.status === 'PENDING_VERIFICATION',
    'Anonymous registration must remain pending',
  );
  const pendingRoleIds = (
    await prisma.applicationRoleAssignment.findMany({
      where: { membershipId: registration.payload.data.membership.id },
      select: { roleId: true },
      orderBy: { roleId: 'asc' },
    })
  ).map(({ roleId }) => roleId);
  assert(
    pendingRoleIds.length === 2 &&
      pendingRoleIds.includes(publicRoleId) &&
      !pendingRoleIds.includes(adminRoleId),
    'Anonymous registration received an unsafe panel audience',
    pendingRoleIds,
  );
  await request('GET', `/az/applications/${applicationId}/access/me`, {
    token: newTokens.accessToken,
    expected: [404],
  });

  await request('POST', '/az/auth/verify-email/request', {
    expected: [202],
    body: { email: newUser.email },
  });
  const verificationToken = `public-registration-verification-${runId}`;
  const latest = await prisma.emailVerificationToken.findFirstOrThrow({
    where: { userId: newUser.id, usedAt: null, supersededAt: null },
    orderBy: { createdAt: 'desc' },
  });
  await prisma.emailVerificationToken.update({
    where: { id: latest.id },
    data: {
      tokenHash: createHash('sha256').update(verificationToken).digest('hex'),
    },
  });
  await request('POST', '/az/auth/verify-email/confirm', {
    body: { token: verificationToken },
  });
  await request('GET', `/az/applications/${applicationId}/access/me`, {
    token: newTokens.accessToken,
  });
  const registeredRuntime = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/bootstrap`,
    { token: newTokens.accessToken },
  );
  assert(
    registeredRuntime.payload.data.panels.map(({ id }) => id).join() ===
      publicPanel.id,
    'Verified public registrant received a panel outside the configured audience',
    registeredRuntime.payload.data.panels,
  );

  const joined = await request(
    'POST',
    `/az/applications/${applicationId}/registration/join`,
    { token: existing.token },
  );
  state.aggregateIds.push(joined.payload.data.membership.id);
  assert(
    joined.payload.data.membership.roles.some(
      ({ role }) => role.isDefault === true,
    ),
    'RBAC self-registration must assign the default role',
    joined.payload.data.membership.roles,
  );
  const joinedRoleIds = joined.payload.data.membership.roles.map(
    ({ role }) => role.id,
  );
  assert(
    joinedRoleIds.includes(publicRoleId) &&
      !joinedRoleIds.includes(adminRoleId),
    'Verified self-join received an unsafe panel audience',
    joinedRoleIds,
  );
  const joinedRuntime = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/bootstrap`,
    { token: existing.token },
  );
  assert(
    joinedRuntime.payload.data.panels.map(({ id }) => id).join() ===
      publicPanel.id,
    'Verified self-join received a panel outside the configured audience',
    joinedRuntime.payload.data.panels,
  );
  await request('POST', `/az/applications/${applicationId}/registration/join`, {
    token: existing.token,
    expected: [409],
  });

  const pendingAudit = await prisma.auditLog.count({
    where: {
      resourceId: registration.payload.data.membership.id,
      action: 'APPLICATION_SELF_REGISTRATION_PENDING',
    },
  });
  const completedEvents = await prisma.outboxEvent.count({
    where: {
      aggregateId: registration.payload.data.membership.id,
      eventType: 'application.self_registration.completed.v1',
    },
  });
  assert(
    pendingAudit === 1 && completedEvents === 1,
    'Registration audit/outbox invariants failed',
    { pendingAudit, completedEvents },
  );

  console.log(
    `\nApplication public-registration API audit passed: ${checks.length}/${checks.length}`,
  );
}

try {
  await main();
} catch (error) {
  console.error(
    `\nApplication public-registration API audit failed: ${error instanceof Error ? error.stack : error}`,
  );
  process.exitCode = 1;
} finally {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
}
