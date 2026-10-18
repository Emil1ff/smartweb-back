import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import {
  cleanupAuditBillingAccounts,
  grantAuditPlan,
} from './lib/platform-account-audit-fixture.mjs';

const baseUrl =
  process.env.WORKSPACE_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api';
const runId = Date.now().toString().slice(-9);
const password = 'WorkspaceAudit123!';
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
const state = { users: [], workspaces: [] };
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
      'x-request-id': `workspace-audit-${runId}`,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const payload = await response.json();
  const passed = expected.includes(response.status);
  checks.push({ method, path, status: response.status, passed });
  console.log(
    `${passed ? 'PASS' : 'FAIL'} ${method.padEnd(6)} ${String(response.status).padEnd(3)} ${path}`,
  );
  assert(passed, `Unexpected HTTP status for ${method} ${path}`, payload);
  return { status: response.status, payload };
}

async function register(label) {
  const email = `workspace.${label}.${runId}@example.test`;
  const result = await request('POST', '/az/auth/register', {
    expected: [201],
    body: {
      username: `workspace${label}${runId}`,
      email,
      password,
      firstName: label,
      lastName: 'Audit',
    },
  });
  state.users.push(result.payload.data.user.id);
  return {
    id: result.payload.data.user.id,
    email,
    token: result.payload.data.tokens.accessToken,
  };
}

async function invite(owner, workspaceId, user, role = 'MEMBER') {
  const result = await request(
    'POST',
    `/az/workspaces/${workspaceId}/invitations`,
    {
      token: owner.token,
      expected: [201],
      body: { email: user.email, role, expiresInHours: 1 },
    },
  );
  return result.payload.data.invitation;
}

async function accept(user, token, expected = [200]) {
  return request('POST', '/az/workspace-invitations/accept', {
    token: user.token,
    expected,
    body: { token },
  });
}

async function cleanup() {
  if (!state.users.length) return;
  await prisma.workspace.deleteMany({
    where: { createdBy: { in: state.users } },
  });
  await prisma.auditLog.deleteMany({ where: { userId: { in: state.users } } });
  await prisma.loginHistory.deleteMany({
    where: { userId: { in: state.users } },
  });
  await cleanupAuditBillingAccounts(prisma, state.users);
  await prisma.user.deleteMany({ where: { id: { in: state.users } } });
}

async function main() {
  const owner = await register('owner');
  const first = await register('first');
  const second = await register('second');
  const outsider = await register('outsider');
  await grantAuditPlan(prisma, owner.id);

  const personalOne = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: { name: 'Personal one', type: 'PERSONAL' },
  });
  const personalTwo = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: { name: 'Personal duplicate', type: 'PERSONAL' },
  });
  const personalId = personalOne.payload.data.workspace.id;
  const secondPersonalId = personalTwo.payload.data.workspace.id;
  state.workspaces.push(personalId, secondPersonalId);
  assert(
    secondPersonalId !== personalId,
    'Multiple personal workspaces were not created independently',
  );
  await request('DELETE', `/az/workspaces/${personalId}`, {
    token: owner.token,
  });
  const deletedNameConflict = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [409],
    body: { name: 'Personal one', type: 'PERSONAL' },
  });
  assert(
    deletedNameConflict.payload.code === 'WORKSPACE_DELETED_NAME_CONFLICT',
    'Deleted workspace name conflict was not reported',
    deletedNameConflict.payload,
  );
  const replacement = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: 'Personal one',
      type: 'PERSONAL',
      conflictResolution: 'CREATE_NEW',
    },
  });
  state.workspaces.push(replacement.payload.data.workspace.id);
  const restored = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: 'Personal one',
      type: 'PERSONAL',
      conflictResolution: 'RESTORE',
    },
  });
  assert(
    restored.payload.data.workspace.id === personalId,
    'Deleted workspace was not restored after confirmation',
  );

  const companyResult = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: `Company ${runId}`,
      slug: `workspace-company-${runId}`,
      type: 'COMPANY',
    },
  });
  const workspaceId = companyResult.payload.data.workspace.id;
  state.workspaces.push(workspaceId);
  await request('GET', `/az/workspaces/${workspaceId}`, {
    token: outsider.token,
    expected: [404],
  });

  const firstInvitation = await invite(owner, workspaceId, first);
  const mismatch = await accept(outsider, firstInvitation.token, [403]);
  assert(
    mismatch.payload.message.includes('başqa'),
    'Workspace error response was not localized',
    mismatch.payload,
  );
  const firstAccepted = await accept(first, firstInvitation.token);
  await accept(first, firstInvitation.token, [409]);
  let firstMembership = firstAccepted.payload.data.membership;

  const staleVersion = firstMembership.version;
  const firstUpdated = await request(
    'PATCH',
    `/az/workspaces/${workspaceId}/members/${firstMembership.id}`,
    {
      token: owner.token,
      body: { role: 'ADMIN', version: firstMembership.version },
    },
  );
  firstMembership = firstUpdated.payload.data.membership;
  await request(
    'PATCH',
    `/az/workspaces/${workspaceId}/members/${firstMembership.id}`,
    {
      token: owner.token,
      expected: [409],
      body: { role: 'MEMBER', version: staleVersion },
    },
  );

  await request('POST', `/az/workspaces/${workspaceId}/invitations`, {
    token: first.token,
    expected: [403],
    body: { email: outsider.email, role: 'ADMIN', expiresInHours: 1 },
  });
  const revoked = await invite(first, workspaceId, outsider);
  await request(
    'DELETE',
    `/az/workspaces/${workspaceId}/invitations/${revoked.id}`,
    { token: first.token },
  );
  await accept(outsider, revoked.token, [409]);
  const selfLeaveInvitation = await invite(owner, workspaceId, outsider);
  const selfLeaveAccepted = await accept(outsider, selfLeaveInvitation.token);
  const selfMembership = selfLeaveAccepted.payload.data.membership;
  await request(
    'DELETE',
    `/az/workspaces/${workspaceId}/members/${selfMembership.id}`,
    {
      token: outsider.token,
      body: { version: selfMembership.version },
    },
  );

  const secondInvitation = await invite(owner, workspaceId, second);
  const secondAccepted = await accept(second, secondInvitation.token);
  const secondMembership = secondAccepted.payload.data.membership;
  const ownerList = await request(
    'GET',
    `/az/workspaces/${workspaceId}/members`,
    { token: owner.token },
  );
  const ownerMembership = ownerList.payload.data.members.find(
    (member) => member.user.id === owner.id,
  );
  await request(
    'DELETE',
    `/az/workspaces/${workspaceId}/members/${ownerMembership.id}`,
    {
      token: owner.token,
      expected: [409],
      body: { version: ownerMembership.version },
    },
  );

  const transfers = await Promise.all([
    request('POST', `/az/workspaces/${workspaceId}/transfer-ownership`, {
      token: owner.token,
      expected: [200, 403],
      body: {
        targetMembershipId: firstMembership.id,
        targetVersion: firstMembership.version,
      },
    }),
    request('POST', `/az/workspaces/${workspaceId}/transfer-ownership`, {
      token: owner.token,
      expected: [200, 403],
      body: {
        targetMembershipId: secondMembership.id,
        targetVersion: secondMembership.version,
      },
    }),
  ]);
  assert(
    transfers
      .map(({ status }) => status)
      .sort()
      .join(',') === '200,403',
    'Concurrent ownership transfer did not produce one winner',
    transfers.map(({ status }) => status),
  );

  const finalList = await request(
    'GET',
    `/az/workspaces/${workspaceId}/members`,
    {
      token: transfers[0].status === 200 ? first.token : second.token,
    },
  );
  const owners = finalList.payload.data.members.filter(
    (member) => member.role === 'OWNER',
  );
  assert(
    owners.length === 1,
    'Workspace must have exactly one active owner',
    owners,
  );
  const finalOwner = owners[0];
  const finalOwnerUser = finalOwner.user.id === first.id ? first : second;
  await request(
    'DELETE',
    `/az/workspaces/${workspaceId}/members/${finalOwner.id}`,
    {
      token: finalOwnerUser.token,
      expected: [409],
      body: { version: finalOwner.version },
    },
  );
  await request('POST', `/az/workspaces/${personalId}/transfer-ownership`, {
    token: owner.token,
    expected: [409],
    body: {
      targetMembershipId: firstMembership.id,
      targetVersion: firstMembership.version,
    },
  });

  const auditCount = await prisma.auditLog.count({ where: { workspaceId } });
  const eventCount = await prisma.outboxEvent.count({
    where: {
      aggregateId: {
        in: [workspaceId, firstMembership.id, secondMembership.id],
      },
    },
  });
  assert(
    auditCount >= 7 && eventCount >= 3,
    'Workspace audit/outbox coverage is incomplete',
    {
      auditCount,
      eventCount,
    },
  );
  console.log(
    `\nWorkspace lifecycle API audit passed: ${checks.length}/${checks.length}`,
  );
}

try {
  await main();
} catch (error) {
  console.error(
    `\nWorkspace lifecycle API audit failed: ${error instanceof Error ? error.stack : error}`,
  );
  process.exitCode = 1;
} finally {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
}
