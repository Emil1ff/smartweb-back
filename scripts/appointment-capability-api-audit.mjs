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

function assertCode(result, code) {
  assert(result.payload?.code === code, `Expected error code ${code}`, {
    status: result.status,
    payload: result.payload,
  });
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
  const alternateProvider = await register('alternate-provider');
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
        name: `Service booking ${runId}`,
        slug: `service-booking-${runId}`,
        templateKey: 'blank',
        accessMode: 'RBAC',
        panelName: 'Bookings',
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
      body: { name: 'Provider' },
    },
  );
  const customerRole = await request(
    'POST',
    `/az/applications/${applicationId}/roles`,
    {
      token: owner.token,
      expected: [201],
      body: { name: 'Customer' },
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
  await inviteAndAccept(applicationId, owner.token, alternateProvider);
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
  const alternateProviderMembership = byUserId.get(alternateProvider.id);
  const customerAMembership = byUserId.get(customerA.id);
  const customerBMembership = byUserId.get(customerB.id);
  assert(
    providerMembership &&
      alternateProviderMembership &&
      customerAMembership &&
      customerBMembership,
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
    alternateProviderMembership,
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
          cancellationWindowMinutes: 10080,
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
  const activated = await request(
    'POST',
    `/az/applications/${applicationId}/capabilities/${installation.id}/activate`,
    {
      token: owner.token,
      body: { version: installation.version },
    },
  );
  await request(
    'GET',
    `/az/applications/${applicationId}/runtime/capabilities/scheduling.appointments/providers?panelId=${panel.id}`,
    { token: provider.token, expected: [404] },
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

  const startAt = new Date(Date.now() + 6 * 24 * 60 * 60_000);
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
  await request(
    'POST',
    `/az/applications/${applicationId}/runtime/capabilities/scheduling.appointments/availability?panelId=${panel.id}`,
    {
      token: alternateProvider.token,
      expected: [201],
      body: {
        weekday: startAt.getUTCDay(),
        startMinute: 9 * 60,
        endMinute: 17 * 60,
      },
    },
  );
  const bookingPath = `/az/applications/${applicationId}/runtime/capabilities/scheduling.appointments/appointments?panelId=${panel.id}`;
  await request(
    'GET',
    `/az/applications/${applicationId}/runtime/capabilities/scheduling.appointments/providers?panelId=${panel.id}`,
    { expected: [401] },
  );
  const forbiddenAvailability = await request(
    'POST',
    `/az/applications/${applicationId}/runtime/capabilities/scheduling.appointments/availability?panelId=${panel.id}`,
    {
      token: customerA.token,
      expected: [403],
      body: {
        providerMembershipId: providerMembership.id,
        weekday: startAt.getUTCDay(),
        startMinute: 18 * 60,
        endMinute: 19 * 60,
      },
    },
  );
  assertCode(forbiddenAvailability, 'APPOINTMENT_ACCESS_FORBIDDEN');
  const forbiddenBooking = await request('POST', bookingPath, {
    token: provider.token,
    expected: [403],
    body: {
      providerMembershipId: alternateProviderMembership.id,
      startAt: startAt.toISOString(),
    },
  });
  assertCode(forbiddenBooking, 'APPOINTMENT_ACCESS_FORBIDDEN');

  const date = startAt.toISOString().slice(0, 10);
  const slots = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/capabilities/scheduling.appointments/slots?panelId=${panel.id}&providerMembershipId=${providerMembership.id}&date=${date}`,
    { token: customerA.token },
  );
  assert(
    slots.payload.data.slots.some(
      (slot) => slot.startAt === startAt.toISOString(),
    ),
    'Generated slots omitted the expected provider slot',
    slots.payload.data,
  );
  const outsideAvailability = new Date(startAt);
  outsideAvailability.setUTCHours(8, 0, 0, 0);
  const offSlot = await request('POST', bookingPath, {
    token: customerA.token,
    expected: [409],
    body: {
      providerMembershipId: providerMembership.id,
      startAt: outsideAvailability.toISOString(),
    },
  });
  assertCode(offSlot, 'APPOINTMENT_OUTSIDE_AVAILABILITY');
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
  const winnerIndex = concurrent.findIndex(({ status }) => status === 201);
  const winningCustomer = [customerA, customerB][winnerIndex];
  const appointment = winner.payload.data.appointment;
  assert(
    !Object.hasOwn(appointment, 'patientProfileId') &&
      !Object.hasOwn(appointment, 'practitionerProfileId'),
    'Generic appointment response exposed retired vertical profile IDs',
    appointment,
  );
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
  const rescheduledStart = new Date(startAt);
  rescheduledStart.setUTCHours(13, 0, 0, 0);
  const rescheduled = await request(
    'PATCH',
    `${bookingPath.replace(/\?.*$/, '')}/${appointment.id}/reschedule?panelId=${panel.id}`,
    {
      token: winningCustomer.token,
      body: {
        version: appointment.version,
        providerMembershipId: alternateProviderMembership.id,
        startAt: rescheduledStart.toISOString(),
        reason: 'Provider change audit',
      },
    },
  );
  assert(
    rescheduled.payload.data.appointment.providerMembershipId ===
      alternateProviderMembership.id &&
      rescheduled.payload.data.appointment.status === 'PENDING',
    'Reschedule did not change provider and reset confirmation',
    rescheduled.payload.data,
  );
  const staleReschedule = await request(
    'PATCH',
    `${bookingPath.replace(/\?.*$/, '')}/${appointment.id}/reschedule?panelId=${panel.id}`,
    {
      token: winningCustomer.token,
      expected: [409],
      body: {
        version: appointment.version,
        providerMembershipId: alternateProviderMembership.id,
        startAt: rescheduledStart.toISOString(),
      },
    },
  );
  assertCode(staleReschedule, 'APPOINTMENT_VERSION_CONFLICT');

  const customerConfirm = await request(
    'PATCH',
    `${bookingPath.replace(/\?.*$/, '')}/${appointment.id}/status?panelId=${panel.id}`,
    {
      token: winningCustomer.token,
      expected: [403],
      body: {
        action: 'CONFIRM',
        version: rescheduled.payload.data.appointment.version,
      },
    },
  );
  assertCode(customerConfirm, 'APPOINTMENT_ACCESS_FORBIDDEN');
  const invalidComplete = await request(
    'PATCH',
    `${bookingPath.replace(/\?.*$/, '')}/${appointment.id}/status?panelId=${panel.id}`,
    {
      token: alternateProvider.token,
      expected: [409],
      body: {
        action: 'COMPLETE',
        version: rescheduled.payload.data.appointment.version,
      },
    },
  );
  assertCode(invalidComplete, 'APPOINTMENT_TRANSITION_INVALID');

  const confirmed = await request(
    'PATCH',
    `${bookingPath.replace(/\?.*$/, '')}/${appointment.id}/status?panelId=${panel.id}`,
    {
      token: alternateProvider.token,
      body: {
        action: 'CONFIRM',
        version: rescheduled.payload.data.appointment.version,
      },
    },
  );
  assert(
    confirmed.payload.data.appointment.status === 'CONFIRMED',
    'Provider could not confirm the appointment',
  );
  const earlyCheckIn = await request(
    'PATCH',
    `${bookingPath.replace(/\?.*$/, '')}/${appointment.id}/status?panelId=${panel.id}`,
    {
      token: alternateProvider.token,
      expected: [409],
      body: {
        action: 'CHECK_IN',
        version: confirmed.payload.data.appointment.version,
      },
    },
  );
  assertCode(earlyCheckIn, 'APPOINTMENT_CHECK_IN_WINDOW_CLOSED');
  const lateCancellation = await request(
    'PATCH',
    `${bookingPath.replace(/\?.*$/, '')}/${appointment.id}/status?panelId=${panel.id}`,
    {
      token: winningCustomer.token,
      expected: [409],
      body: {
        action: 'CANCEL',
        version: confirmed.payload.data.appointment.version,
      },
    },
  );
  assertCode(lateCancellation, 'APPOINTMENT_CANCELLATION_WINDOW_CLOSED');

  await request(
    'POST',
    `/az/applications/${applicationId}/capabilities/${installation.id}/suspend`,
    {
      token: owner.token,
      body: { version: activated.payload.data.capability.version },
    },
  );
  await request(
    'GET',
    `/az/applications/${applicationId}/runtime/capabilities/scheduling.appointments/providers?panelId=${panel.id}`,
    { token: provider.token, expected: [404] },
  );

  console.log(
    `Appointment capability API audit passed: ${checks} HTTP checks across authorization, slots, concurrency, rescheduling, transitions and lifecycle revocation.`,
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
