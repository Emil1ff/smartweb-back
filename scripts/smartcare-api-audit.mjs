import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import {
  cleanupAuditBillingAccounts,
  grantAuditPlan,
} from './lib/platform-account-audit-fixture.mjs';

const baseUrl =
  process.env.SMARTCARE_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api';
const runId = Date.now().toString().slice(-9);
const password = 'SmartCareAudit123!';
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
const state = {
  userIds: [],
  aggregateIds: [],
  workspaceId: null,
  workspaceIds: [],
  applicationIds: [],
};
let checks = 0;

function assert(condition, message, details) {
  if (!condition)
    throw new Error(
      `${message}${details ? `: ${JSON.stringify(details)}` : ''}`,
    );
}

function track(...ids) {
  state.aggregateIds.push(...ids.filter(Boolean));
}

function assertCode(result, expectedCode) {
  assert(
    result.payload?.code === expectedCode,
    `Expected error code ${expectedCode}`,
    result.payload,
  );
}

async function request(method, path, { token, body, expected = [200] } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      'x-request-id': `smartcare-audit-${runId}`,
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
  const email = `smartcare.${label}.${runId}@example.test`;
  const result = await request('POST', '/az/auth/register', {
    expected: [201],
    body: {
      username: `smartcare${label}${runId}`,
      email,
      password,
    },
  });
  const { user, tokens } = result.payload.data;
  state.userIds.push(user.id);
  track(user.id, tokens.sessionId);
  return { id: user.id, email, token: tokens.accessToken };
}

async function createApplication(ownerToken, workspaceId, label) {
  const result = await request(
    'POST',
    `/az/workspaces/${workspaceId}/applications`,
    {
      token: ownerToken,
      expected: [201],
      body: {
        name: `SmartCare ${label} ${runId}`,
        slug: `smartcare-${label.toLowerCase()}-${runId}`,
        templateKey: 'blank',
        accessMode: 'RBAC',
        panelName: `${label} hospital`,
      },
    },
  );
  const application = result.payload.data.application;
  state.applicationIds.push(application.id);
  const panel = await prisma.applicationPanel.findFirstOrThrow({
    where: { applicationId: application.id, surfaceType: 'DASHBOARD' },
    select: { id: true, version: true },
  });
  track(application.id, panel.id);
  return { id: application.id, panel };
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
  track(value.id);
  await request('POST', '/az/application-invitations/accept', {
    token: user.token,
    body: { token: value.token },
  });
}

async function listMemberships(ownerToken, applicationId) {
  const result = await request(
    'GET',
    `/az/applications/${applicationId}/members`,
    { token: ownerToken },
  );
  const memberships = result.payload.data.memberships;
  track(...memberships.map(({ id }) => id));
  return new Map(
    memberships.map((membership) => [membership.userId, membership]),
  );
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

async function putPatient(
  ownerToken,
  applicationId,
  membershipId,
  body,
  options = {},
) {
  return request(
    'PUT',
    `/az/applications/${applicationId}/smartcare/patients/${membershipId}`,
    { token: ownerToken, body, ...options },
  );
}

async function putPractitioner(
  ownerToken,
  applicationId,
  membershipId,
  body,
  options = {},
) {
  return request(
    'PUT',
    `/az/applications/${applicationId}/smartcare/practitioners/${membershipId}`,
    { token: ownerToken, body, ...options },
  );
}

async function cleanup() {
  if (state.workspaceIds.length) {
    const workspaceIds = [...new Set(state.workspaceIds)];
    const deleted = await prisma.workspace.deleteMany({
      where: { id: { in: state.workspaceIds } },
    });
    assert(
      deleted.count === workspaceIds.length,
      'SmartCare workspaces were not hard-deleted cleanly',
      { expected: workspaceIds.length, actual: deleted.count },
    );
    const applicationIds = [...new Set(state.applicationIds)];
    const [applications, patients, practitioners, assignments, appointments] =
      await Promise.all([
        prisma.application.count({ where: { id: { in: applicationIds } } }),
        prisma.patientProfile.count({
          where: { applicationId: { in: applicationIds } },
        }),
        prisma.practitionerProfile.count({
          where: { applicationId: { in: applicationIds } },
        }),
        prisma.careTeamAssignment.count({
          where: { applicationId: { in: applicationIds } },
        }),
        prisma.capabilityAppointment.count({
          where: { applicationId: { in: applicationIds } },
        }),
      ]);
    assert(
      applications + patients + practitioners + assignments + appointments ===
        0,
      'SmartCare tenant hard-delete left clinical graph rows behind',
      { applications, patients, practitioners, assignments, appointments },
    );
  }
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
  const patientA = await register('patienta');
  const patientB = await register('patientb');
  await grantAuditPlan(prisma, owner.id);

  const workspaceResult = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: `SmartCare Audit ${runId}`,
      slug: `smartcare-audit-${runId}`,
      type: 'COMPANY',
      panelMode: 'MULTIPLE',
    },
  });
  state.workspaceId = workspaceResult.payload.data.workspace.id;
  state.workspaceIds.push(state.workspaceId);
  track(state.workspaceId);

  const secondaryWorkspaceResult = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: `SmartCare Tenant Audit ${runId}`,
      slug: `smartcare-tenant-audit-${runId}`,
      type: 'COMPANY',
      panelMode: 'MULTIPLE',
    },
  });
  const secondaryWorkspaceId =
    secondaryWorkspaceResult.payload.data.workspace.id;
  state.workspaceIds.push(secondaryWorkspaceId);
  track(secondaryWorkspaceId);

  const applicationA = await createApplication(
    owner.token,
    state.workspaceId,
    'Alpha',
  );
  const applicationB = await createApplication(
    owner.token,
    secondaryWorkspaceId,
    'Beta',
  );

  await inviteAndAccept(applicationA.id, owner.token, provider);
  await inviteAndAccept(applicationA.id, owner.token, patientA);
  await inviteAndAccept(applicationA.id, owner.token, patientB);

  const membersA = await listMemberships(owner.token, applicationA.id);
  const membersB = await listMemberships(owner.token, applicationB.id);
  const ownerMembershipA = membersA.get(owner.id);
  const ownerMembershipB = membersB.get(owner.id);
  const providerMembership = membersA.get(provider.id);
  const patientAMembership = membersA.get(patientA.id);
  const patientBMembership = membersA.get(patientB.id);
  assert(
    ownerMembershipA &&
      ownerMembershipB &&
      providerMembership &&
      patientAMembership &&
      patientBMembership,
    'Expected application memberships were not listed',
  );

  const unauthorizedDirectory = await request(
    'GET',
    `/az/applications/${applicationA.id}/smartcare/directory`,
    { token: patientA.token, expected: [404] },
  );
  assertCode(unauthorizedDirectory, 'APPLICATION_ACCESS_NOT_FOUND');
  await putPatient(
    patientA.token,
    applicationA.id,
    patientAMembership.id,
    { version: 0, medicalRecordNumber: `DENIED-${runId}` },
    { expected: [404] },
  );

  const patientAResult = await putPatient(
    owner.token,
    applicationA.id,
    patientAMembership.id,
    { version: 0, medicalRecordNumber: `MRN-A-${runId}` },
  );
  const patientAProfile = patientAResult.payload.data.profile;
  track(patientAProfile.id);
  assert(
    patientAProfile.version === 1 && patientAProfile.status === 'ACTIVE',
    'Patient profile did not start at the expected version and status',
    patientAProfile,
  );

  const patientAUpdated = await putPatient(
    owner.token,
    applicationA.id,
    patientAMembership.id,
    { version: 1, medicalRecordNumber: `MRN-A2-${runId}` },
  );
  assert(
    patientAUpdated.payload.data.profile.version === 2,
    'Patient profile version did not advance',
    patientAUpdated.payload.data.profile,
  );
  const stalePatientUpdate = await putPatient(
    owner.token,
    applicationA.id,
    patientAMembership.id,
    { version: 1, status: 'SUSPENDED' },
    { expected: [409] },
  );
  assertCode(stalePatientUpdate, 'SMARTCARE_PATIENT_VERSION_CONFLICT');

  const duplicatePatient = await putPatient(
    owner.token,
    applicationA.id,
    patientAMembership.id,
    { version: 0, medicalRecordNumber: `MRN-DUP-${runId}` },
    { expected: [409] },
  );
  assertCode(duplicatePatient, 'SMARTCARE_PATIENT_PROFILE_CONFLICT');

  const patientBResult = await putPatient(
    owner.token,
    applicationA.id,
    patientBMembership.id,
    { version: 0, medicalRecordNumber: `MRN-B-${runId}` },
  );
  const patientBProfile = patientBResult.payload.data.profile;
  track(patientBProfile.id);

  const practitionerResult = await putPractitioner(
    owner.token,
    applicationA.id,
    providerMembership.id,
    {
      version: 0,
      practitionerNumber: `PRC-${runId}`,
      licenseNumber: `LIC-${runId}`,
      specialty: 'Cardiology',
    },
  );
  const practitionerProfile = practitionerResult.payload.data.profile;
  track(practitionerProfile.id);

  const providerPatientResult = await putPatient(
    owner.token,
    applicationA.id,
    providerMembership.id,
    { version: 0, medicalRecordNumber: `MRN-DOCTOR-${runId}` },
  );
  const providerPatientProfile = providerPatientResult.payload.data.profile;
  track(providerPatientProfile.id);

  const foreignPractitionerResult = await putPractitioner(
    owner.token,
    applicationB.id,
    ownerMembershipB.id,
    {
      version: 0,
      practitionerNumber: `PRC-FOREIGN-${runId}`,
      specialty: 'Neurology',
    },
  );
  const foreignPractitionerProfile =
    foreignPractitionerResult.payload.data.profile;
  track(foreignPractitionerProfile.id);

  const crossApplicationMembership = await putPatient(
    owner.token,
    applicationA.id,
    ownerMembershipB.id,
    { version: 0, medicalRecordNumber: `MRN-FOREIGN-${runId}` },
    { expected: [400] },
  );
  assertCode(crossApplicationMembership, 'SMARTCARE_MEMBERSHIP_SCOPE_INVALID');

  const unauthorizedAssignment = await request(
    'POST',
    `/az/applications/${applicationA.id}/smartcare/care-team`,
    {
      token: patientA.token,
      expected: [404],
      body: {
        patientProfileId: patientAProfile.id,
        practitionerProfileId: practitionerProfile.id,
      },
    },
  );
  assertCode(unauthorizedAssignment, 'APPLICATION_ACCESS_NOT_FOUND');

  const crossApplicationAssignment = await request(
    'POST',
    `/az/applications/${applicationA.id}/smartcare/care-team`,
    {
      token: owner.token,
      expected: [400],
      body: {
        patientProfileId: patientAProfile.id,
        practitionerProfileId: foreignPractitionerProfile.id,
      },
    },
  );
  assertCode(crossApplicationAssignment, 'SMARTCARE_PROFILE_SCOPE_INVALID');

  const selfCareAssignment = await request(
    'POST',
    `/az/applications/${applicationA.id}/smartcare/care-team`,
    {
      token: owner.token,
      expected: [400],
      body: {
        patientProfileId: providerPatientProfile.id,
        practitionerProfileId: practitionerProfile.id,
      },
    },
  );
  assertCode(selfCareAssignment, 'SMARTCARE_SELF_CARE_ASSIGNMENT_FORBIDDEN');

  const futureAssignmentStart = new Date(Date.now() + 30 * 24 * 60 * 60_000);
  futureAssignmentStart.setUTCHours(13, 0, 0, 0);
  const futureAssignmentResult = await request(
    'POST',
    `/az/applications/${applicationA.id}/smartcare/care-team`,
    {
      token: owner.token,
      expected: [201],
      body: {
        patientProfileId: patientBProfile.id,
        practitionerProfileId: practitionerProfile.id,
        role: 'CONSULTING',
        startsAt: futureAssignmentStart.toISOString(),
      },
    },
  );
  const futureAssignment = futureAssignmentResult.payload.data.assignment;
  track(futureAssignment.id);
  const cancelledFutureAssignment = await request(
    'PATCH',
    `/az/applications/${applicationA.id}/smartcare/care-team/${futureAssignment.id}/end`,
    {
      token: owner.token,
      body: {
        version: futureAssignment.version,
        reason: 'Cancelled before care starts',
      },
    },
  );
  const cancelledFuture = cancelledFutureAssignment.payload.data.assignment;
  assert(
    cancelledFuture.status === 'ENDED' &&
      new Date(cancelledFuture.endedAt).toISOString() ===
        futureAssignmentStart.toISOString() &&
      cancelledFuture.endReason === 'Cancelled before care starts',
    'Future assignment cancellation did not produce a zero-length interval',
    cancelledFuture,
  );

  const assignmentResult = await request(
    'POST',
    `/az/applications/${applicationA.id}/smartcare/care-team`,
    {
      token: owner.token,
      expected: [201],
      body: {
        patientProfileId: patientAProfile.id,
        practitionerProfileId: practitionerProfile.id,
        role: 'PRIMARY',
      },
    },
  );
  const assignment = assignmentResult.payload.data.assignment;
  track(assignment.id);
  assert(
    assignment.version === 1 && assignment.status === 'ACTIVE',
    'Care-team assignment did not start active at version 1',
    assignment,
  );

  const duplicateAssignment = await request(
    'POST',
    `/az/applications/${applicationA.id}/smartcare/care-team`,
    {
      token: owner.token,
      expected: [409],
      body: {
        patientProfileId: patientAProfile.id,
        practitionerProfileId: practitionerProfile.id,
      },
    },
  );
  assertCode(duplicateAssignment, 'SMARTCARE_ACTIVE_ASSIGNMENT_EXISTS');

  const directory = await request(
    'GET',
    `/az/applications/${applicationA.id}/smartcare/directory`,
    { token: owner.token },
  );
  assert(
    directory.payload.data.patients.some(
      ({ id, version, membership }) =>
        id === patientAProfile.id &&
        version === 2 &&
        membership.user.isActive === true,
    ) &&
      directory.payload.data.practitioners.some(
        ({ id, membership }) =>
          id === practitionerProfile.id && membership.user.isActive === true,
      ) &&
      directory.payload.data.careTeam.some(({ id }) => id === assignment.id),
    'Owner directory omitted SmartCare identities or assignments',
    directory.payload.data,
  );

  const patientMe = await request(
    'GET',
    `/az/applications/${applicationA.id}/smartcare/me`,
    { token: patientA.token },
  );
  assert(
    patientMe.payload.data.patientProfile?.id === patientAProfile.id &&
      patientMe.payload.data.careTeam.some(({ id }) => id === assignment.id),
    'Patient self view omitted its profile or care team',
    patientMe.payload.data,
  );

  const foreignMe = await request(
    'GET',
    `/az/applications/${applicationB.id}/smartcare/me`,
    { token: patientA.token, expected: [404] },
  );
  assertCode(foreignMe, 'APPLICATION_RUNTIME_ACCESS_NOT_FOUND');

  const foreignAssignmentLookup = await request(
    'PATCH',
    `/az/applications/${applicationB.id}/smartcare/care-team/${assignment.id}/end`,
    {
      token: owner.token,
      expected: [404],
      body: { version: assignment.version },
    },
  );
  assertCode(foreignAssignmentLookup, 'SMARTCARE_ASSIGNMENT_NOT_FOUND');

  const providerRoleResult = await request(
    'POST',
    `/az/applications/${applicationA.id}/roles`,
    {
      token: owner.token,
      expected: [201],
      body: { name: 'SmartCare Doctor' },
    },
  );
  const patientRoleResult = await request(
    'POST',
    `/az/applications/${applicationA.id}/roles`,
    {
      token: owner.token,
      expected: [201],
      body: { name: 'SmartCare Patient' },
    },
  );
  const providerRoleId = providerRoleResult.payload.data.role.id;
  const patientRoleId = patientRoleResult.payload.data.role.id;
  track(providerRoleId, patientRoleId);

  await request(
    'PUT',
    `/az/applications/${applicationA.id}/panels/${applicationA.panel.id}/audience-roles`,
    {
      token: owner.token,
      body: {
        roleIds: [providerRoleId, patientRoleId],
        version: applicationA.panel.version,
      },
    },
  );
  await assignRole(
    owner.token,
    applicationA.id,
    providerMembership,
    providerRoleId,
  );
  await assignRole(
    owner.token,
    applicationA.id,
    patientAMembership,
    patientRoleId,
  );
  await assignRole(
    owner.token,
    applicationA.id,
    patientBMembership,
    patientRoleId,
  );

  const installed = await request(
    'POST',
    `/az/applications/${applicationA.id}/capabilities`,
    {
      token: owner.token,
      expected: [201],
      body: {
        capabilityKey: 'scheduling.appointments',
        config: {
          timezone: 'UTC',
          slotMinutes: 30,
          cancellationWindowMinutes: 0,
          requireCareRelationship: true,
        },
        panelIds: [applicationA.panel.id],
        roleBindings: [
          { roleId: providerRoleId, scope: 'ACCESS' },
          { roleId: providerRoleId, scope: 'INITIATOR' },
          { roleId: patientRoleId, scope: 'ACCESS' },
          { roleId: patientRoleId, scope: 'PARTICIPANT' },
        ],
      },
    },
  );
  const installation = installed.payload.data.capability;
  track(installation.id);
  assert(
    installation.config.requireCareRelationship === true,
    'Appointment capability did not retain strict care opt-in',
    installation.config,
  );
  await request(
    'POST',
    `/az/applications/${applicationA.id}/capabilities/${installation.id}/activate`,
    {
      token: owner.token,
      body: { version: installation.version },
    },
  );
  const draft = await request(
    'GET',
    `/az/applications/${applicationA.id}/draft`,
    { token: owner.token },
  );
  await request('POST', `/az/applications/${applicationA.id}/publish`, {
    token: owner.token,
    expected: [201],
    body: { expectedRevision: draft.payload.data.draft.revision },
  });

  const startAt = new Date(Date.now() + 7 * 24 * 60 * 60_000);
  startAt.setUTCHours(12, 0, 0, 0);
  const date = startAt.toISOString().slice(0, 10);
  const availability = await request(
    'POST',
    `/az/applications/${applicationA.id}/runtime/capabilities/scheduling.appointments/availability?panelId=${applicationA.panel.id}`,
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
  track(availability.payload.data.availability.id);

  const cancelledFutureAvailability = await request(
    'POST',
    `/az/applications/${applicationA.id}/runtime/capabilities/scheduling.appointments/availability?panelId=${applicationA.panel.id}`,
    {
      token: provider.token,
      expected: [201],
      body: {
        weekday: futureAssignmentStart.getUTCDay(),
        startMinute: 9 * 60,
        endMinute: 17 * 60,
      },
    },
  );
  track(cancelledFutureAvailability.payload.data.availability.id);

  const providersPath = `/az/applications/${applicationA.id}/runtime/capabilities/scheduling.appointments/providers?panelId=${applicationA.panel.id}`;
  const assignedProviders = await request('GET', providersPath, {
    token: patientA.token,
  });
  assert(
    assignedProviders.payload.data.providers.length === 1 &&
      assignedProviders.payload.data.providers[0].id ===
        providerMembership.id &&
      !Object.hasOwn(
        assignedProviders.payload.data.providers[0].practitionerProfile ?? {},
        'practitionerNumber',
      ),
    'Assigned provider directory drifted or exposed a clinical identifier',
    assignedProviders.payload.data.providers,
  );
  const unassignedProviders = await request('GET', providersPath, {
    token: patientB.token,
  });
  assert(
    unassignedProviders.payload.data.providers.length === 0,
    'Unassigned patient received appointment providers',
    unassignedProviders.payload.data.providers,
  );

  const slotsPath =
    `/az/applications/${applicationA.id}/runtime/capabilities/scheduling.appointments/slots` +
    `?providerMembershipId=${providerMembership.id}&date=${date}&panelId=${applicationA.panel.id}`;
  const assignedSlots = await request('GET', slotsPath, {
    token: patientA.token,
  });
  assert(
    assignedSlots.payload.data.slots.some(
      (slot) => slot.startAt === startAt.toISOString(),
    ),
    'Assigned patient did not receive the expected bookable slot',
    assignedSlots.payload.data.slots,
  );
  const unassignedSlots = await request('GET', slotsPath, {
    token: patientB.token,
    expected: [403],
  });
  assertCode(unassignedSlots, 'SMARTCARE_CARE_RELATIONSHIP_REQUIRED');

  const cancelledFutureSlotsPath =
    `/az/applications/${applicationA.id}/runtime/capabilities/scheduling.appointments/slots` +
    `?providerMembershipId=${providerMembership.id}&date=${futureAssignmentStart.toISOString().slice(0, 10)}&panelId=${applicationA.panel.id}`;
  const cancelledFutureSlots = await request('GET', cancelledFutureSlotsPath, {
    token: patientB.token,
    expected: [403],
  });
  assertCode(cancelledFutureSlots, 'SMARTCARE_CARE_RELATIONSHIP_REQUIRED');

  const bookingPath = `/az/applications/${applicationA.id}/runtime/capabilities/scheduling.appointments/appointments?panelId=${applicationA.panel.id}`;
  const unassignedBooking = await request('POST', bookingPath, {
    token: patientB.token,
    expected: [403],
    body: {
      providerMembershipId: providerMembership.id,
      startAt: new Date(startAt.getTime() + 30 * 60_000).toISOString(),
      reason: 'Unassigned relationship must fail',
    },
  });
  assertCode(unassignedBooking, 'SMARTCARE_CARE_RELATIONSHIP_REQUIRED');

  const ownerWithoutProfile = await request('POST', bookingPath, {
    token: owner.token,
    expected: [409],
    body: {
      providerMembershipId: providerMembership.id,
      startAt: new Date(startAt.getTime() + 60 * 60_000).toISOString(),
      reason: 'Owner still needs a patient profile',
    },
  });
  assertCode(ownerWithoutProfile, 'SMARTCARE_PATIENT_PROFILE_REQUIRED');

  const ownerPatientResult = await putPatient(
    owner.token,
    applicationA.id,
    ownerMembershipA.id,
    { version: 0, medicalRecordNumber: `MRN-OWNER-${runId}` },
  );
  const ownerPatientProfile = ownerPatientResult.payload.data.profile;
  track(ownerPatientProfile.id);
  const ownerOverride = await request('POST', bookingPath, {
    token: owner.token,
    expected: [201],
    body: {
      providerMembershipId: providerMembership.id,
      startAt: new Date(startAt.getTime() + 60 * 60_000).toISOString(),
      reason: 'Owner assignment override with active profiles',
    },
  });
  const ownerAppointment = ownerOverride.payload.data.appointment;
  track(ownerAppointment.id);
  assert(
    ownerAppointment.patientProfileId === ownerPatientProfile.id &&
      ownerAppointment.practitionerProfileId === practitionerProfile.id,
    'Owner override did not retain mandatory clinical profile bindings',
    ownerAppointment,
  );

  let releaseCareLock;
  let markCareLockReady;
  const careLockRelease = new Promise((resolve) => {
    releaseCareLock = resolve;
  });
  const careLockReady = new Promise((resolve) => {
    markCareLockReady = resolve;
  });
  const patientCareLockKey = `${applicationA.id}:smartcare:patient:${patientAMembership.id}`;
  const careLockHolder = prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${patientCareLockKey})) IS NULL AS locked`;
      markCareLockReady();
      await careLockRelease;
    },
    { timeout: 10_000 },
  );
  await careLockReady;
  const bookingPromise = request('POST', bookingPath, {
    token: patientA.token,
    expected: [201],
    body: {
      providerMembershipId: providerMembership.id,
      startAt: startAt.toISOString(),
      reason: 'SmartCare relationship audit',
    },
  });
  try {
    const bookingBarrier = await Promise.race([
      bookingPromise.then(() => 'settled'),
      new Promise((resolve) => setTimeout(() => resolve('blocked'), 250)),
    ]);
    assert(
      bookingBarrier === 'blocked',
      'Strict booking did not wait for the shared SmartCare advisory lock',
    );
  } finally {
    releaseCareLock();
    await careLockHolder;
  }
  const booked = await bookingPromise;
  const appointment = booked.payload.data.appointment;
  track(appointment.id);
  assert(
    appointment.patientProfileId === patientAProfile.id &&
      appointment.practitionerProfileId === practitionerProfile.id,
    'Care-required booking did not persist the matching clinical profiles',
    appointment,
  );
  assert(
    !Object.hasOwn(appointment.patientProfile ?? {}, 'medicalRecordNumber') &&
      !Object.hasOwn(
        appointment.practitionerProfile ?? {},
        'practitionerNumber',
      ),
    'Generic appointment response exposed clinical identifiers',
    appointment,
  );

  let mismatchedTripleRejected = false;
  try {
    await prisma.capabilityAppointment.update({
      where: { id: appointment.id },
      data: { patientProfileId: patientBProfile.id },
    });
  } catch (error) {
    mismatchedTripleRejected = error?.code === 'P2003';
  }
  assert(
    mismatchedTripleRejected,
    'Database accepted a patient profile bound to a different customer membership',
  );

  const confirmed = await request(
    'PATCH',
    `/az/applications/${applicationA.id}/runtime/capabilities/scheduling.appointments/appointments/${appointment.id}/status?panelId=${applicationA.panel.id}`,
    {
      token: provider.token,
      body: { action: 'CONFIRM', version: appointment.version },
    },
  );
  assert(
    confirmed.payload.data.appointment.status === 'CONFIRMED',
    'Assigned practitioner could not confirm the appointment',
    confirmed.payload.data.appointment,
  );
  const historicalStart = new Date(
    Math.max(
      new Date(assignment.startsAt).getTime() + 1_000,
      Date.now() - 30_000,
    ),
  );
  assert(
    historicalStart <= new Date(),
    'Historical transition fixture start unexpectedly remained in the future',
    { historicalStart, assignmentStart: assignment.startsAt },
  );
  await prisma.capabilityAppointment.update({
    where: { id: appointment.id },
    data: {
      startAt: historicalStart,
      endAt: new Date(historicalStart.getTime() + 30 * 60_000),
    },
  });

  const unauthorizedEnd = await request(
    'PATCH',
    `/az/applications/${applicationA.id}/smartcare/care-team/${assignment.id}/end`,
    {
      token: patientA.token,
      expected: [404],
      body: { version: assignment.version },
    },
  );
  assertCode(unauthorizedEnd, 'APPLICATION_ACCESS_NOT_FOUND');

  const ended = await request(
    'PATCH',
    `/az/applications/${applicationA.id}/smartcare/care-team/${assignment.id}/end`,
    {
      token: owner.token,
      body: { version: assignment.version, reason: 'Care transferred' },
    },
  );
  const endedAssignment = ended.payload.data.assignment;
  assert(
    endedAssignment.status === 'ENDED' && endedAssignment.version === 2,
    'Care-team assignment did not end with a version increment',
    endedAssignment,
  );

  const historicalCheckIn = await request(
    'PATCH',
    `/az/applications/${applicationA.id}/runtime/capabilities/scheduling.appointments/appointments/${appointment.id}/status?panelId=${applicationA.panel.id}`,
    {
      token: provider.token,
      body: {
        action: 'CHECK_IN',
        version: confirmed.payload.data.appointment.version,
      },
    },
  );
  assert(
    historicalCheckIn.payload.data.appointment.status === 'CHECKED_IN',
    'Historical assignment interval did not authorize an appointment transition',
    historicalCheckIn.payload.data.appointment,
  );

  const staleAssignmentEnd = await request(
    'PATCH',
    `/az/applications/${applicationA.id}/smartcare/care-team/${assignment.id}/end`,
    {
      token: owner.token,
      expected: [409],
      body: { version: assignment.version, reason: 'Stale command' },
    },
  );
  assertCode(staleAssignmentEnd, 'SMARTCARE_ASSIGNMENT_VERSION_CONFLICT');

  const postEndBooking = await request('POST', bookingPath, {
    token: patientA.token,
    expected: [403],
    body: {
      providerMembershipId: providerMembership.id,
      startAt: new Date(startAt.getTime() + 90 * 60_000).toISOString(),
      reason: 'Ended relationship must fail',
    },
  });
  assertCode(postEndBooking, 'SMARTCARE_CARE_RELATIONSHIP_REQUIRED');

  const [auditRows, outboxRows] = await Promise.all([
    prisma.auditLog.findMany({
      where: {
        workspaceId: state.workspaceId,
        applicationId: applicationA.id,
        action: { startsWith: 'SMARTCARE_' },
      },
      select: { action: true, resourceId: true },
    }),
    prisma.outboxEvent.findMany({
      where: {
        aggregateId: {
          in: [patientAProfile.id, practitionerProfile.id, assignment.id],
        },
        eventType: { startsWith: 'smartcare.' },
      },
      select: { eventType: true, aggregateId: true },
    }),
  ]);
  const auditActions = new Set(auditRows.map(({ action }) => action));
  const eventTypes = new Set(outboxRows.map(({ eventType }) => eventType));
  for (const action of [
    'SMARTCARE_PATIENT_PROFILE_UPSERTED',
    'SMARTCARE_PRACTITIONER_PROFILE_UPSERTED',
    'SMARTCARE_CARE_TEAM_ASSIGNED',
    'SMARTCARE_CARE_TEAM_ENDED',
  ])
    assert(
      auditActions.has(action),
      `Missing SmartCare audit action ${action}`,
    );
  for (const eventType of [
    'smartcare.patient-profile.upserted.v1',
    'smartcare.practitioner-profile.upserted.v1',
    'smartcare.care-team.assigned.v1',
    'smartcare.care-team.ended.v1',
  ])
    assert(
      eventTypes.has(eventType),
      `Missing SmartCare outbox event ${eventType}`,
    );

  console.log(
    `SmartCare API audit passed: ${checks} HTTP checks across owner authorization, tenant isolation, optimistic versions, care-team identity, and strict appointment relationships.`,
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
