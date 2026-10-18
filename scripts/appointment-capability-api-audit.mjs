import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import {
  cleanupAuditBillingAccounts,
  grantAuditPlan,
} from './lib/platform-account-audit-fixture.mjs';

const baseUrl =
  process.env.APPOINTMENT_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api';
const runId = Date.now().toString().slice(-9);
const password = 'AppointmentAudit123!';
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
const state = { userIds: [], aggregateIds: [], workspaceId: null };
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
      'x-request-id': `appointment-audit-${runId}`,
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

async function register(label) {
  const email = `appointment.${label}.${runId}@example.test`;
  const result = await request('POST', '/az/auth/register', {
    expected: [201],
    body: {
      username: `appointment${label}${runId}`,
      email,
      password,
    },
  });
  const { user, tokens } = result.payload.data;
  state.userIds.push(user.id);
  state.aggregateIds.push(user.id, tokens.sessionId);
  return { id: user.id, email, token: tokens.accessToken };
}

async function inviteAndAccept(applicationId, ownerToken, user) {
  const invitation = await request(
    'POST',
    `/az/applications/${applicationId}/invitations`,
    {
      token: ownerToken,
      expected: [201],
      body: { email: user.email, expiresInHours: 24 },
    },
  );
  const value = invitation.payload.data.invitation;
  state.aggregateIds.push(value.id);
  await request('POST', '/az/application-invitations/accept', {
    token: user.token,
    body: { token: value.token },
  });
}

async function assignRole(ownerToken, applicationId, membership, roleId) {
  await request(
    'PUT',
    `/az/applications/${applicationId}/members/${membership.id}/roles`,
    {
      token: ownerToken,
      body: { roleIds: [roleId], version: membership.version },
    },
  );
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
  const owner = await register('owner');
  const provider = await register('provider');
  const customerA = await register('customer-a');
  const customerB = await register('customer-b');
  await grantAuditPlan(prisma, owner.id);

  const workspace = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: `Appointment Audit ${runId}`,
      slug: `appointment-audit-${runId}`,
      type: 'COMPANY',
      panelMode: 'MULTIPLE',
    },
  });
  state.workspaceId = workspace.payload.data.workspace.id;
  state.aggregateIds.push(state.workspaceId);

  const application = await request(
    'POST',
    `/az/workspaces/${state.workspaceId}/applications`,
    {
      token: owner.token,
      expected: [201],
      body: {
        name: `Hospital ${runId}`,
        slug: `hospital-${runId}`,
        templateKey: 'blank',
        accessMode: 'RBAC',
        panelName: 'Hospital',
      },
    },
  );
  const applicationId = application.payload.data.application.id;
  state.aggregateIds.push(applicationId);
  const panel = await prisma.applicationPanel.findFirstOrThrow({
    where: { applicationId, surfaceType: 'DASHBOARD' },
    select: { id: true, version: true },
  });

  const providerRole = await request(
    'POST',
    `/az/applications/${applicationId}/roles`,
    {
      token: owner.token,
      expected: [201],
      body: { name: 'Doctor' },
    },
  );
  const customerRole = await request(
    'POST',
    `/az/applications/${applicationId}/roles`,
    {
      token: owner.token,
      expected: [201],
      body: { name: 'Patient' },
    },
  );
  const providerRoleId = providerRole.payload.data.role.id;
  const customerRoleId = customerRole.payload.data.role.id;
  await request(
    'PUT',
    `/az/applications/${applicationId}/panels/${panel.id}/audience-roles`,
    {
      token: owner.token,
      body: {
        roleIds: [providerRoleId, customerRoleId],
        version: panel.version,
      },
    },
  );

  await inviteAndAccept(applicationId, owner.token, provider);
  await inviteAndAccept(applicationId, owner.token, customerA);
  await inviteAndAccept(applicationId, owner.token, customerB);
  const members = await request(
    'GET',
    `/az/applications/${applicationId}/members`,
    { token: owner.token },
  );
  const byUserId = new Map(
    members.payload.data.memberships.map((membership) => [
      membership.userId,
      membership,
    ]),
  );
  const providerMembership = byUserId.get(provider.id);
  const customerAMembership = byUserId.get(customerA.id);
  const customerBMembership = byUserId.get(customerB.id);
  assert(
    providerMembership && customerAMembership && customerBMembership,
    'Accepted memberships were not listed',
  );
  await assignRole(
    owner.token,
    applicationId,
    providerMembership,
    providerRoleId,
  );
  await assignRole(
    owner.token,
    applicationId,
    customerAMembership,
    customerRoleId,
  );
  await assignRole(
    owner.token,
    applicationId,
    customerBMembership,
    customerRoleId,
  );

  const installed = await request(
    'POST',
    `/az/applications/${applicationId}/capabilities`,
    {
      token: owner.token,
      expected: [201],
      body: {
        capabilityKey: 'scheduling.appointments',
        config: {
          timezone: 'UTC',
          slotMinutes: 30,
          cancellationWindowMinutes: 0,
        },
        panelIds: [panel.id],
        roleBindings: [
          { roleId: providerRoleId, scope: 'ACCESS' },
          { roleId: providerRoleId, scope: 'INITIATOR' },
          { roleId: customerRoleId, scope: 'ACCESS' },
          { roleId: customerRoleId, scope: 'PARTICIPANT' },
        ],
      },
    },
  );
  const installation = installed.payload.data.capability;
  await request(
    'POST',
    `/az/applications/${applicationId}/capabilities/${installation.id}/activate`,
    {
      token: owner.token,
      body: { version: installation.version },
    },
  );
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

  const startAt = new Date(Date.now() + 7 * 24 * 60 * 60_000);
  startAt.setUTCHours(12, 0, 0, 0);
  await request(
    'POST',
    `/az/applications/${applicationId}/runtime/capabilities/scheduling.appointments/availability?panelId=${panel.id}`,
    {
      token: provider.token,
      expected: [201],
      body: {
        weekday: startAt.getUTCDay(),
        startMinute: 9 * 60,
        endMinute: 17 * 60,
      },
    },
  );
  const bookingPath = `/az/applications/${applicationId}/runtime/capabilities/scheduling.appointments/appointments?panelId=${panel.id}`;
  const bookingBody = {
    providerMembershipId: providerMembership.id,
    startAt: startAt.toISOString(),
    reason: 'Concurrency audit',
  };
  const concurrent = await Promise.all([
    request('POST', bookingPath, {
      token: customerA.token,
      body: bookingBody,
      expected: [201, 409],
    }),
    request('POST', bookingPath, {
      token: customerB.token,
      body: bookingBody,
      expected: [201, 409],
    }),
  ]);
  assert(
    concurrent
      .map(({ status }) => status)
      .sort()
      .join() === '201,409',
    'Concurrent bookings did not produce exactly one winner',
    concurrent.map(({ status, payload }) => ({
      status,
      code: payload?.code,
    })),
  );
  const winner = concurrent.find(({ status }) => status === 201);
  const appointment = winner.payload.data.appointment;
  assert(
    concurrent.find(({ status }) => status === 409)?.payload.code ===
      'APPOINTMENT_TIME_CONFLICT',
    'Concurrent loser used the wrong stable conflict code',
  );

  const providerAppointments = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/capabilities/scheduling.appointments/appointments?panelId=${panel.id}&limit=100`,
    { token: provider.token },
  );
  assert(
    providerAppointments.payload.data.appointments.length === 1,
    'Provider should see exactly the winning appointment',
    providerAppointments.payload.data,
  );
  const confirmed = await request(
    'PATCH',
    `/az/applications/${applicationId}/runtime/capabilities/scheduling.appointments/appointments/${appointment.id}/status?panelId=${panel.id}`,
    {
      token: provider.token,
      body: { action: 'CONFIRM', version: appointment.version },
    },
  );
  assert(
    confirmed.payload.data.appointment.status === 'CONFIRMED',
    'Provider could not confirm the appointment',
  );

  console.log(
    `Appointment capability API audit passed: ${checks} HTTP checks with serialized booking concurrency.`,
  );
}

try {
  await main();
} finally {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
}
