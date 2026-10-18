import 'dotenv/config';
import { createHash } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import {
  cleanupAuditBillingAccounts,
  grantAuditPlan,
} from './lib/platform-account-audit-fixture.mjs';

const baseUrl =
  process.env.APPLICATION_ACCESS_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api';
const runId = Date.now().toString().slice(-9);
const password = 'ApplicationAccess123!';
const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString:
      process.env.DATABASE_URL ??
      'postgresql://postgres:1234@127.0.0.1:5433/smart_back',
  }),
});
const state = { users: [], workspaceIds: [], aggregateIds: [] };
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
      'x-request-id': `application-access-audit-${runId}`,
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
  const email = `appaccess.${label}.${runId}@example.test`;
  const result = await request('POST', '/az/auth/register', {
    expected: [201],
    body: {
      username: `appaccess${label}${runId}`,
      email,
      password,
    },
  });
  const user = result.payload.data.user;
  state.users.push(user.id);
  state.aggregateIds.push(user.id, result.payload.data.tokens.sessionId);
  return {
    id: user.id,
    email,
    token: result.payload.data.tokens.accessToken,
  };
}

async function cleanup() {
  if (state.workspaceIds.length)
    await prisma.workspace.deleteMany({
      where: { id: { in: state.workspaceIds } },
    });
  const ids = [...new Set([...state.aggregateIds, ...state.users])];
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

async function invite(applicationId, ownerToken, user, expiresInHours = 72) {
  const result = await request(
    'POST',
    `/az/applications/${applicationId}/invitations`,
    {
      token: ownerToken,
      expected: [201],
      body: { email: user.email, expiresInHours },
    },
  );
  const invitation = result.payload.data.invitation;
  state.aggregateIds.push(invitation.id);
  return invitation;
}

async function main() {
  const owner = await register('owner');
  const member = await register('member');
  const outsider = await register('outsider');
  const revokedUser = await register('revoked');
  await grantAuditPlan(prisma, owner.id);
  const workspace = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: `Application Access ${runId}`,
      slug: `application-access-${runId}`,
      type: 'PERSONAL',
    },
  });
  const simpleWorkspaceId = workspace.payload.data.workspace.id;
  state.workspaceIds.push(simpleWorkspaceId);
  state.aggregateIds.push(simpleWorkspaceId);

  const simpleResult = await request(
    'POST',
    `/az/workspaces/${simpleWorkspaceId}/applications`,
    {
      token: owner.token,
      expected: [201],
      body: {
        name: `Simple App ${runId}`,
        slug: `simple-app-${runId}`,
        accessMode: 'SIMPLE',
      },
    },
  );
  const simpleId = simpleResult.payload.data.application.id;
  state.aggregateIds.push(simpleId);
  const ownerMembership = await prisma.applicationMembership.findUnique({
    where: {
      applicationId_userId: { applicationId: simpleId, userId: owner.id },
    },
  });
  assert(
    ownerMembership?.role === 'OWNER' && ownerMembership.status === 'ACTIVE',
    'Application creator was not bootstrapped as active owner',
  );
  state.aggregateIds.push(ownerMembership.id);

  const initialMembers = await request(
    'GET',
    `/az/applications/${simpleId}/members`,
    {
      token: owner.token,
    },
  );
  assert(
    initialMembers.payload.data.memberships.length === 1,
    'Initial owner membership count is invalid',
  );
  await request('GET', `/az/applications/${simpleId}/members`, {
    token: outsider.token,
    expected: [404],
  });

  const memberInvitation = await invite(simpleId, owner.token, member);
  assert(
    /^[A-Za-z0-9_-]{43}$/.test(memberInvitation.token),
    'Invitation token entropy/format is invalid',
  );
  const storedInvitation = await prisma.applicationInvitation.findUnique({
    where: { id: memberInvitation.id },
  });
  assert(
    storedInvitation.tokenHash !== memberInvitation.token,
    'Raw invitation token was persisted',
  );
  assert(
    storedInvitation.tokenHash ===
      createHash('sha256').update(memberInvitation.token).digest('hex'),
    'Invitation token hash is invalid',
  );
  const invitationEvents = await prisma.outboxEvent.findMany({
    where: { aggregateId: memberInvitation.id },
    select: { payload: true },
  });
  assert(
    invitationEvents.every(
      ({ payload }) =>
        !JSON.stringify(payload).includes(memberInvitation.token),
    ),
    'Raw invitation token leaked into the durable outbox',
  );
  const listedInvitations = await request(
    'GET',
    `/az/applications/${simpleId}/invitations`,
    {
      token: owner.token,
    },
  );
  assert(
    listedInvitations.payload.data.invitations.every(
      (item) => !('token' in item) && !('tokenHash' in item),
    ),
    'Invitation list leaked token material',
  );
  await request('POST', '/az/application-invitations/accept', {
    token: outsider.token,
    expected: [403],
    body: { token: memberInvitation.token },
  });
  const accepted = await request('POST', '/az/application-invitations/accept', {
    token: member.token,
    body: { token: memberInvitation.token },
  });
  let memberMembership = accepted.payload.data.membership;
  state.aggregateIds.push(memberMembership.id);
  assert(
    memberMembership.role === 'USER',
    'Accepted SIMPLE membership role is invalid',
  );
  await request('POST', '/az/application-invitations/accept', {
    token: member.token,
    expected: [409],
    body: { token: memberInvitation.token },
  });
  await request('GET', `/az/applications/${simpleId}/members`, {
    token: member.token,
    expected: [404],
  });
  await request('POST', `/az/applications/${simpleId}/invitations`, {
    token: owner.token,
    expected: [409],
    body: { email: member.email },
  });

  const suspended = await request(
    'PATCH',
    `/az/applications/${simpleId}/members/${memberMembership.id}`,
    {
      token: owner.token,
      body: { status: 'SUSPENDED', version: memberMembership.version },
    },
  );
  memberMembership = suspended.payload.data.membership;
  await request(
    'PATCH',
    `/az/applications/${simpleId}/members/${memberMembership.id}`,
    {
      token: owner.token,
      expected: [409],
      body: { status: 'ACTIVE', version: memberMembership.version - 1 },
    },
  );
  const reactivated = await request(
    'PATCH',
    `/az/applications/${simpleId}/members/${memberMembership.id}`,
    {
      token: owner.token,
      body: { status: 'ACTIVE', version: memberMembership.version },
    },
  );
  memberMembership = reactivated.payload.data.membership;
  await request(
    'PATCH',
    `/az/applications/${simpleId}/members/${ownerMembership.id}`,
    {
      token: owner.token,
      expected: [409],
      body: { status: 'SUSPENDED', version: ownerMembership.version },
    },
  );
  await request(
    'DELETE',
    `/az/applications/${simpleId}/members/${ownerMembership.id}`,
    {
      token: owner.token,
      expected: [409],
    },
  );

  const superseded = await invite(simpleId, owner.token, outsider);
  const activeOutsiderInvitation = await invite(
    simpleId,
    owner.token,
    outsider,
  );
  await request('POST', '/az/application-invitations/accept', {
    token: outsider.token,
    expected: [409],
    body: { token: superseded.token },
  });
  const outsiderAccepted = await request(
    'POST',
    '/az/application-invitations/accept',
    {
      token: outsider.token,
      body: { token: activeOutsiderInvitation.token },
    },
  );
  const outsiderMembership = outsiderAccepted.payload.data.membership;
  state.aggregateIds.push(outsiderMembership.id);
  await request(
    'DELETE',
    `/az/applications/${simpleId}/members/${outsiderMembership.id}`,
    {
      token: owner.token,
    },
  );
  const outsiderReinvite = await invite(simpleId, owner.token, outsider);
  const outsiderReactivated = await request(
    'POST',
    '/az/application-invitations/accept',
    {
      token: outsider.token,
      body: { token: outsiderReinvite.token },
    },
  );
  assert(
    outsiderReactivated.payload.data.membership.id === outsiderMembership.id,
    'Re-invitation did not safely reactivate the existing membership identity',
  );

  const revoked = await invite(simpleId, owner.token, revokedUser);
  await request(
    'DELETE',
    `/az/applications/${simpleId}/invitations/${revoked.id}`,
    {
      token: owner.token,
    },
  );
  await request('POST', '/az/application-invitations/accept', {
    token: revokedUser.token,
    expected: [409],
    body: { token: revoked.token },
  });
  const expired = await invite(simpleId, owner.token, revokedUser, 1);
  await prisma.applicationInvitation.update({
    where: { id: expired.id },
    data: { expiresAt: new Date(Date.now() - 1_000) },
  });
  await request('POST', '/az/application-invitations/accept', {
    token: revokedUser.token,
    expected: [410],
    body: { token: expired.token },
  });

  const rbacWorkspace = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: `Application Access RBAC ${runId}`,
      slug: `application-access-rbac-${runId}`,
      type: 'COMPANY',
    },
  });
  const rbacWorkspaceId = rbacWorkspace.payload.data.workspace.id;
  state.workspaceIds.push(rbacWorkspaceId);
  state.aggregateIds.push(rbacWorkspaceId);
  const rbacResult = await request(
    'POST',
    `/az/workspaces/${rbacWorkspaceId}/applications`,
    {
      token: owner.token,
      expected: [201],
      body: {
        name: `RBAC App ${runId}`,
        slug: `rbac-app-${runId}`,
        accessMode: 'RBAC',
      },
    },
  );
  const rbacId = rbacResult.payload.data.application.id;
  state.aggregateIds.push(rbacId);
  const rbacRoles = await prisma.applicationRole.findMany({
    where: { applicationId: rbacId },
  });
  assert(
    rbacRoles.length === 2 &&
      rbacRoles.some(({ isOwner }) => isOwner) &&
      rbacRoles.some(({ isDefault }) => isDefault),
    'RBAC system owner/default roles were not bootstrapped',
  );
  state.aggregateIds.push(...rbacRoles.map(({ id }) => id));
  const rbacModelResult = await request(
    'POST',
    `/az/applications/${rbacId}/models`,
    {
      token: owner.token,
      expected: [201],
      body: {
        key: 'order',
        name: 'Order',
        pluralName: 'Orders',
        fields: [
          { key: 'number', label: 'Number', type: 'TEXT', required: true },
        ],
      },
    },
  );
  const rbacModel = rbacModelResult.payload.data.model;
  state.aggregateIds.push(
    rbacModel.id,
    ...rbacModel.fields.map(({ id }) => id),
  );
  const modelPermissions = await prisma.applicationPermission.findMany({
    where: { applicationId: rbacId, code: { startsWith: 'order.' } },
  });
  assert(
    modelPermissions.length === 5 &&
      ['View', 'Create', 'Update', 'Delete', 'Export'].every((action) =>
        modelPermissions.some(({ code }) => code === `order.${action}`),
      ),
    'RBAC model CRUD/export permissions were not generated',
  );
  state.aggregateIds.push(...modelPermissions.map(({ id }) => id));
  const rbacInvitation = await invite(rbacId, owner.token, member);
  const rbacAccepted = await request(
    'POST',
    '/az/application-invitations/accept',
    {
      token: member.token,
      body: { token: rbacInvitation.token },
    },
  );
  const rbacMembershipId = rbacAccepted.payload.data.membership.id;
  state.aggregateIds.push(rbacMembershipId);
  const defaultAssignments = await prisma.applicationRoleAssignment.count({
    where: { membershipId: rbacMembershipId, role: { isDefault: true } },
  });
  assert(
    defaultAssignments === 1,
    'RBAC invitation did not assign the default application role',
  );

  await request('GET', `/az/applications/${simpleId}/roles`, {
    token: owner.token,
    expected: [409],
  });
  await request('GET', `/az/applications/${rbacId}/roles`, {
    token: member.token,
    expected: [404],
  });
  const permissionCatalog = await request(
    'GET',
    `/az/applications/${rbacId}/permissions`,
    { token: owner.token },
  );
  assert(
    permissionCatalog.payload.data.permissions.length === 6 &&
      permissionCatalog.payload.data.permissions.some(
        ({ code }) => code === 'system.audit.View',
      ),
    'Application permission catalog did not expose generated permissions',
  );
  const roleList = await request('GET', `/az/applications/${rbacId}/roles`, {
    token: owner.token,
  });
  const systemOwnerRole = roleList.payload.data.roles.find(
    ({ isOwner }) => isOwner,
  );
  const defaultRole = roleList.payload.data.roles.find(
    ({ isDefault }) => isDefault,
  );
  await request(
    'PATCH',
    `/az/applications/${rbacId}/roles/${systemOwnerRole.id}`,
    {
      token: owner.token,
      expected: [403],
      body: { name: 'Changed owner', version: systemOwnerRole.version },
    },
  );
  const customRoleResult = await request(
    'POST',
    `/az/applications/${rbacId}/roles`,
    {
      token: owner.token,
      expected: [201],
      body: { name: 'Content Editor', priority: 200 },
    },
  );
  const customRole = customRoleResult.payload.data.role;
  state.aggregateIds.push(customRole.id);
  await request('POST', `/az/applications/${rbacId}/roles`, {
    token: owner.token,
    expected: [409],
    body: { name: ' content   editor ', priority: 100 },
  });
  const permissionIds = modelPermissions.slice(0, 2).map(({ id }) => id);
  const permissionsUpdated = await request(
    'PUT',
    `/az/applications/${rbacId}/roles/${customRole.id}/permissions`,
    {
      token: owner.token,
      body: { permissionIds, version: customRole.version },
    },
  );
  assert(
    permissionsUpdated.payload.data.role.permissions.length === 2,
    'Application role permissions were not replaced',
  );
  await request(
    'PUT',
    `/az/applications/${rbacId}/roles/${customRole.id}/permissions`,
    {
      token: owner.token,
      expected: [409],
      body: { permissionIds, version: customRole.version },
    },
  );
  const membershipWithCustomRole = await request(
    'PUT',
    `/az/applications/${rbacId}/members/${rbacMembershipId}/roles`,
    {
      token: owner.token,
      body: {
        roleIds: [defaultRole.id, customRole.id],
        version: rbacAccepted.payload.data.membership.version,
      },
    },
  );
  assert(
    membershipWithCustomRole.payload.data.membership.roles.length === 2,
    'Multiple application roles were not assigned to the member',
  );
  await request('DELETE', `/az/applications/${rbacId}/roles/${customRole.id}`, {
    token: owner.token,
    expected: [409],
  });
  await request(
    'PUT',
    `/az/applications/${rbacId}/members/${rbacMembershipId}/roles`,
    {
      token: owner.token,
      body: {
        roleIds: [defaultRole.id],
        version: membershipWithCustomRole.payload.data.membership.version,
      },
    },
  );
  await request('DELETE', `/az/applications/${rbacId}/roles/${customRole.id}`, {
    token: owner.token,
  });

  await prisma.applicationMembership.update({
    where: { id: memberMembership.id },
    data: { role: 'OWNER' },
  });
  const ownerRows = await prisma.applicationMembership.findMany({
    where: {
      applicationId: simpleId,
      role: 'OWNER',
      status: 'ACTIVE',
      deletedAt: null,
    },
  });
  const tokenByUser = new Map([
    [owner.id, owner.token],
    [member.id, member.token],
  ]);
  const ownerRace = await Promise.all(
    ownerRows.map((row) =>
      request('PATCH', `/az/applications/${simpleId}/members/${row.id}`, {
        token: tokenByUser.get(row.userId),
        expected: [200, 409],
        body: { status: 'SUSPENDED', version: row.version },
      }),
    ),
  );
  assert(
    ownerRace.filter(({ status }) => status === 200).length === 1 &&
      ownerRace.filter(({ status }) => status === 409).length === 1,
    'Concurrent owner suspension did not preserve exactly one active owner',
  );
  const activeOwnerCount = await prisma.applicationMembership.count({
    where: {
      applicationId: simpleId,
      role: 'OWNER',
      status: 'ACTIVE',
      deletedAt: null,
    },
  });
  assert(
    activeOwnerCount === 1,
    'Last-owner invariant failed after concurrent requests',
  );

  console.log(
    `\nApplication access API audit passed: ${checks.length}/${checks.length}`,
  );
}

try {
  await main();
} catch (error) {
  console.error(
    `\nApplication access API audit failed: ${error instanceof Error ? error.stack : error}`,
  );
  process.exitCode = 1;
} finally {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
}
