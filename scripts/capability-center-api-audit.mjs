import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

const baseUrl =
  process.env.CAPABILITY_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api';
const runId = Date.now().toString().slice(-9);
const rootIdentifier = process.env.LOCAL_ROOT_EMAIL ?? 'root@smartweb.local';
const rootPassword = process.env.LOCAL_ROOT_PASSWORD ?? 'SmartWebRoot123!';
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
const state = { workspaceIds: [] };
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
      'x-request-id': `capability-center-audit-${runId}`,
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
  return payload;
}

async function cleanup() {
  if (!state.workspaceIds.length) return;
  const applicationIds = (
    await prisma.application.findMany({
      where: { workspaceId: { in: state.workspaceIds } },
      select: { id: true },
    })
  ).map(({ id }) => id);
  if (applicationIds.length) {
    await prisma.outboxEvent.deleteMany({
      where: {
        OR: applicationIds.map((applicationId) => ({
          payload: { path: ['applicationId'], equals: applicationId },
        })),
      },
    });
  }
  await prisma.workspace.deleteMany({
    where: { id: { in: state.workspaceIds } },
  });
}

async function loginRoot() {
  const result = await request('POST', '/az/auth/login', {
    body: { identifier: rootIdentifier, password: rootPassword },
  });
  return result.data.tokens.accessToken;
}

async function main() {
  await request('GET', '/az/capabilities/catalog', { expected: [401] });
  const token = await loginRoot();

  const catalog = await request('GET', '/az/capabilities/catalog', { token });
  const items = catalog.data.items;
  assert(items.length === 22, 'Capability catalog size changed', {
    total: items.length,
  });
  const landing = items.find(({ key }) => key === 'core.landing-builder');
  assert(
    landing?.availability === 'CORE' && landing.installable === false,
    'Application-native landing capability is not represented honestly',
    landing,
  );
  const video = items.find(({ key }) => key === 'communication.video-calls');
  const reports = items.find(({ key }) => key === 'analytics.reports-export');
  const search = items.find(({ key }) => key === 'search.application-search');
  const appointments = items.find(
    ({ key }) => key === 'scheduling.appointments',
  );
  assert(
    reports?.availability === 'BETA' &&
      reports.installable === true &&
      reports.providerRegistered === true,
    'Reports export must be backed by the native provider',
    reports,
  );
  assert(
    search?.availability === 'BETA' &&
      search.installable === true &&
      search.providerRegistered === true,
    'Application search must be backed by the native provider',
    search,
  );
  assert(
    appointments?.availability === 'BETA' &&
      appointments.installable === true &&
      appointments.providerRegistered === true,
    'Appointments must be backed by the native scheduling provider',
    appointments,
  );
  assert(
    video?.availability === 'PLANNED' &&
      video.installable === false &&
      video.providerRegistered === false,
    'Video capability must remain visibly planned until its provider exists',
    video,
  );

  const planned = await request(
    'GET',
    '/en/capabilities/catalog?availability=PLANNED',
    { token },
  );
  const expectedPlannedKeys = items
    .filter((item) => item.availability === 'PLANNED')
    .map((item) => item.key)
    .sort();
  const actualPlannedKeys = planned.data.items.map((item) => item.key).sort();
  assert(
    expectedPlannedKeys.length > 0 &&
      planned.data.total === expectedPlannedKeys.length &&
      planned.data.items.length === expectedPlannedKeys.length &&
      JSON.stringify(actualPlannedKeys) ===
        JSON.stringify(expectedPlannedKeys) &&
      planned.data.items.every(
        (item) =>
          item.availability === 'PLANNED' &&
          !item.installable &&
          !item.providerRegistered,
      ),
    'PLANNED catalog filter diverged from the full catalog',
    {
      expectedPlannedKeys,
      actualPlannedKeys,
      total: planned.data.total,
    },
  );
  const communication = await request(
    'GET',
    '/ru/capabilities/catalog?category=COMMUNICATION',
    { token },
  );
  assert(
    communication.data.items.length >= 3,
    'Communication catalog entries are missing',
  );
  await request('GET', '/az/capabilities/catalog/missing.capability', {
    token,
    expected: [404],
  });

  const workspace = await request('POST', '/az/workspaces', {
    token,
    expected: [201],
    body: {
      name: `Capability audit ${runId}`,
      slug: `capability-audit-${runId}`,
      type: 'COMPANY',
      panelMode: 'MULTIPLE',
    },
  });
  const workspaceId = workspace.data.workspace.id;
  state.workspaceIds.push(workspaceId);
  const application = await request(
    'POST',
    `/az/workspaces/${workspaceId}/applications`,
    {
      token,
      expected: [201],
      body: {
        name: `Capability app ${runId}`,
        slug: `capability-app-${runId}`,
        templateKey: 'blank',
        accessMode: 'RBAC',
        panelName: 'Admin',
      },
    },
  );
  const applicationId = application.data.application.id;
  const panel = await prisma.applicationPanel.findFirstOrThrow({
    where: { applicationId, surfaceType: 'DASHBOARD' },
    select: { id: true },
  });
  const role = await prisma.applicationRole.findFirstOrThrow({
    where: { applicationId, isOwner: false, isActive: true, deletedAt: null },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    select: { id: true },
  });
  const customerRoleResponse = await request(
    'POST',
    `/az/applications/${applicationId}/roles`,
    {
      token,
      expected: [201],
      body: {
        name: `Appointment customer ${runId}`,
        description: 'Capability audit participant role',
      },
    },
  );
  const customerRole = customerRoleResponse.data.role;

  const installations = await request(
    'GET',
    `/az/applications/${applicationId}/capabilities`,
    { token },
  );
  assert(
    installations.data.capabilities.length === 0,
    'A new application must not contain fake optional installations',
  );

  const eligibility = await request(
    'POST',
    `/az/applications/${applicationId}/capabilities/eligibility`,
    {
      token,
      body: {
        capabilityKey: 'communication.video-calls',
        panelIds: [],
        roleBindings: [],
      },
    },
  );
  assert(
    eligibility.data.eligibility.eligible === false &&
      eligibility.data.eligibility.checks.some(
        ({ code }) => code === 'CAPABILITY_PROVIDER_UNAVAILABLE',
      ),
    'Planned capability eligibility must explain provider unavailability',
    eligibility.data.eligibility,
  );

  const rejectedInstall = await request(
    'POST',
    `/az/applications/${applicationId}/capabilities`,
    {
      token,
      expected: [409],
      body: {
        capabilityKey: 'communication.video-calls',
        panelIds: [],
        roleBindings: [],
      },
    },
  );
  assert(
    rejectedInstall.code === 'CAPABILITY_NOT_INSTALLABLE',
    'Planned capability installation used the wrong stable error code',
    rejectedInstall,
  );
  const persisted = await prisma.applicationCapability.count({
    where: { applicationId },
  });
  assert(
    persisted === 0,
    'Rejected planned capability left a partial installation',
  );

  const reportsEligibility = await request(
    'POST',
    `/az/applications/${applicationId}/capabilities/eligibility`,
    {
      token,
      body: {
        capabilityKey: 'analytics.reports-export',
        config: { defaultFormat: 'CSV', maxRows: 50 },
        panelIds: [panel.id],
        roleBindings: [{ roleId: role.id, scope: 'ACCESS' }],
      },
    },
  );
  assert(
    reportsEligibility.data.eligibility.eligible === true,
    'Native reports provider should be eligible with valid bindings',
    reportsEligibility.data.eligibility,
  );
  const installedReports = await request(
    'POST',
    `/az/applications/${applicationId}/capabilities`,
    {
      token,
      expected: [201],
      body: {
        capabilityKey: 'analytics.reports-export',
        config: { defaultFormat: 'CSV', maxRows: 50 },
        panelIds: [panel.id],
        roleBindings: [{ roleId: role.id, scope: 'ACCESS' }],
      },
    },
  );
  const reportsInstallation = installedReports.data.capability;
  assert(
    reportsInstallation.status === 'DRAFT',
    'Installable provider must begin in DRAFT state',
    reportsInstallation,
  );
  const activatedReports = await request(
    'POST',
    `/az/applications/${applicationId}/capabilities/${reportsInstallation.id}/activate`,
    {
      token,
      body: { version: reportsInstallation.version },
    },
  );
  assert(
    activatedReports.data.capability.status === 'ACTIVE',
    'Eligible native reports provider did not activate',
    activatedReports.data.capability,
  );

  const appointmentEligibility = await request(
    'POST',
    `/az/applications/${applicationId}/capabilities/eligibility`,
    {
      token,
      body: {
        capabilityKey: 'scheduling.appointments',
        config: {
          timezone: 'Asia/Baku',
          slotMinutes: 30,
          cancellationWindowMinutes: 120,
        },
        panelIds: [panel.id],
        roleBindings: [
          { roleId: role.id, scope: 'ACCESS' },
          { roleId: role.id, scope: 'INITIATOR' },
          { roleId: customerRole.id, scope: 'ACCESS' },
          { roleId: customerRole.id, scope: 'PARTICIPANT' },
        ],
      },
    },
  );
  assert(
    appointmentEligibility.data.eligibility.eligible === true,
    'Appointments should be eligible with separate provider/customer roles',
    appointmentEligibility.data.eligibility,
  );
  const installedAppointments = await request(
    'POST',
    `/az/applications/${applicationId}/capabilities`,
    {
      token,
      expected: [201],
      body: {
        capabilityKey: 'scheduling.appointments',
        config: {
          timezone: 'Asia/Baku',
          slotMinutes: 30,
          cancellationWindowMinutes: 120,
        },
        panelIds: [panel.id],
        roleBindings: [
          { roleId: role.id, scope: 'ACCESS' },
          { roleId: role.id, scope: 'INITIATOR' },
          { roleId: customerRole.id, scope: 'ACCESS' },
          { roleId: customerRole.id, scope: 'PARTICIPANT' },
        ],
      },
    },
  );
  const activatedAppointments = await request(
    'POST',
    `/az/applications/${applicationId}/capabilities/${installedAppointments.data.capability.id}/activate`,
    {
      token,
      body: { version: installedAppointments.data.capability.version },
    },
  );
  assert(
    activatedAppointments.data.capability.status === 'ACTIVE',
    'Appointments provider did not activate',
    activatedAppointments.data.capability,
  );
  const searchableModel = await request(
    'POST',
    `/az/applications/${applicationId}/models`,
    {
      token,
      expected: [201],
      body: {
        key: 'article',
        name: 'Article',
        pluralName: 'Articles',
        fields: [
          {
            key: 'title',
            label: 'Title',
            type: 'TEXT',
            required: true,
            indexed: true,
            searchable: true,
          },
          {
            key: 'body',
            label: 'Body',
            type: 'LONG_TEXT',
            searchable: true,
          },
        ],
      },
    },
  );
  assert(
    searchableModel.data.model.key === 'article',
    'Search audit model was not created',
    searchableModel,
  );

  const searchEligibility = await request(
    'POST',
    `/az/applications/${applicationId}/capabilities/eligibility`,
    {
      token,
      body: {
        capabilityKey: 'search.application-search',
        config: { modelKeys: ['article'], resultLimit: 5 },
        panelIds: [panel.id],
        roleBindings: [{ roleId: role.id, scope: 'ACCESS' }],
      },
    },
  );
  assert(
    searchEligibility.data.eligibility.eligible === true,
    'Application search should be eligible for a searchable model',
    searchEligibility.data.eligibility,
  );
  const installedSearch = await request(
    'POST',
    `/az/applications/${applicationId}/capabilities`,
    {
      token,
      expected: [201],
      body: {
        capabilityKey: 'search.application-search',
        config: { modelKeys: ['article'], resultLimit: 5 },
        panelIds: [panel.id],
        roleBindings: [{ roleId: role.id, scope: 'ACCESS' }],
      },
    },
  );
  const activatedSearch = await request(
    'POST',
    `/az/applications/${applicationId}/capabilities/${installedSearch.data.capability.id}/activate`,
    {
      token,
      body: { version: installedSearch.data.capability.version },
    },
  );
  assert(
    activatedSearch.data.capability.status === 'ACTIVE',
    'Application search provider did not activate',
    activatedSearch.data.capability,
  );

  const draft = await request(
    'GET',
    `/az/applications/${applicationId}/draft`,
    { token },
  );
  await request('POST', `/az/applications/${applicationId}/publish`, {
    token,
    expected: [201],
    body: { expectedRevision: draft.data.draft.revision },
  });
  const appointmentProviders = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/capabilities/scheduling.appointments/providers?panelId=${panel.id}`,
    { token },
  );
  assert(
    Array.isArray(appointmentProviders.data.providers),
    'Appointments providers endpoint returned an invalid contract',
    appointmentProviders.data,
  );
  const article = await request(
    'POST',
    `/az/applications/${applicationId}/data/article`,
    {
      token,
      expected: [201],
      body: {
        data: {
          title: `SmartWeb capability ${runId}`,
          body: 'Permission-aware application search audit record',
        },
      },
    },
  );
  const searchResult = await request(
    'POST',
    `/az/applications/${applicationId}/runtime/capabilities/search.application-search/search`,
    {
      token,
      body: { query: 'SmartWeb', modelKeys: ['article'], limit: 5 },
    },
  );
  assert(
    searchResult.data.resultCount === 1 &&
      searchResult.data.groups[0]?.records[0]?.id === article.data.record.id,
    'Application search did not return the permitted matching record',
    searchResult.data,
  );

  console.log(
    `Capability center API audit passed: ${checks.length} HTTP checks, ${items.length} catalog entries.`,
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
