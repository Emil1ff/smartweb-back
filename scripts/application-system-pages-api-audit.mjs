import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import {
  cleanupAuditBillingAccounts,
  grantAuditPlan,
} from './lib/platform-account-audit-fixture.mjs';

const baseUrl =
  process.env.APPLICATION_SYSTEM_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api';
const runId = Date.now().toString().slice(-9);
const password = 'ApplicationSystem123!';
const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString:
      process.env.DATABASE_URL ??
      'postgresql://postgres:1234@127.0.0.1:5433/smart_back',
  }),
});
const state = { userIds: [], workspaceIds: [] };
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
      'x-request-id': `application-system-audit-${runId}`,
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

async function register(label) {
  const result = await request('POST', '/az/auth/register', {
    expected: [201],
    body: {
      username: `appsystem${label}${runId}`,
      email: `appsystem.${label}.${runId}@example.test`,
      password,
    },
  });
  state.userIds.push(result.data.user.id);
  return {
    id: result.data.user.id,
    token: result.data.tokens.accessToken,
  };
}

async function cleanup() {
  const applicationIds = state.workspaceIds.length
    ? (
        await prisma.application.findMany({
          where: { workspaceId: { in: state.workspaceIds } },
          select: { id: true },
        })
      ).map(({ id }) => id)
    : [];
  if (applicationIds.length)
    await prisma.outboxEvent.deleteMany({
      where: {
        OR: applicationIds.map((applicationId) => ({
          payload: { path: ['applicationId'], equals: applicationId },
        })),
      },
    });
  if (state.workspaceIds.length)
    await prisma.workspace.deleteMany({
      where: { id: { in: state.workspaceIds } },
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
  const owner = await register('owner');
  const member = await register('member');
  const outsider = await register('outsider');
  await grantAuditPlan(prisma, owner.id);

  const workspace = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: `Application System ${runId}`,
      slug: `application-system-${runId}`,
      type: 'PERSONAL',
    },
  });
  const simpleWorkspaceId = workspace.data.workspace.id;
  state.workspaceIds.push(simpleWorkspaceId);
  const created = await request(
    'POST',
    `/az/workspaces/${simpleWorkspaceId}/applications`,
    {
      token: owner.token,
      expected: [201],
      body: {
        name: `System App ${runId}`,
        slug: `system-app-${runId}`,
        accessMode: 'SIMPLE',
      },
    },
  );
  const applicationId = created.data.application.id;
  const memberMembership = await prisma.applicationMembership.create({
    data: { applicationId, userId: member.id, role: 'USER', status: 'ACTIVE' },
  });

  const systemPages = await prisma.builderPage.findMany({
    where: { applicationId, type: 'SYSTEM' },
    select: { slug: true, presentation: true, accessPolicy: true },
  });
  assert(systemPages.length === 4, 'System page count is invalid', systemPages);
  assert(
    systemPages.every((page) => page.presentation?.systemBinding?.resource),
    'A system page has no runtime binding',
    systemPages,
  );
  const simpleSettings = systemPages.find((page) => page.slug === 'settings');
  assert(
    simpleSettings?.accessPolicy?.ownerOnly === true,
    'Settings page must be owner-only',
    simpleSettings,
  );

  const initialProfile = await request(
    'GET',
    `/az/applications/${applicationId}/system/profile`,
    { token: member.token },
  );
  assert(
    initialProfile.data.applicationProfile === null,
    'Initial application profile must be empty',
  );
  const profile = await request(
    'PATCH',
    `/az/applications/${applicationId}/system/profile`,
    {
      token: member.token,
      body: {
        displayName: 'Application Member',
        jobTitle: 'Editor',
        version: 0,
      },
    },
  );
  assert(
    profile.data.applicationProfile.version === 1,
    'Profile version invalid',
  );
  await request('PATCH', `/az/applications/${applicationId}/system/profile`, {
    token: member.token,
    expected: [409],
    body: { displayName: 'Stale', version: 0 },
  });

  const preferences = await request(
    'PATCH',
    `/az/applications/${applicationId}/system/preferences`,
    {
      token: member.token,
      body: {
        locale: 'az',
        timezone: 'Asia/Baku',
        notificationsEnabled: true,
        version: 0,
      },
    },
  );
  assert(
    preferences.data.preferences.version === 1,
    'Preference version invalid',
  );

  await request('GET', `/az/applications/${applicationId}/system/settings`, {
    token: member.token,
    expected: [404],
  });
  const settingsResult = await request(
    'GET',
    `/az/applications/${applicationId}/system/settings`,
    { token: owner.token },
  );
  let settings = settingsResult.data.settings;
  const disabled = await request(
    'PATCH',
    `/az/applications/${applicationId}/system/settings`,
    {
      token: owner.token,
      body: {
        allowMemberProfileEditing: false,
        currency: 'AZN',
        defaultTimezone: 'Asia/Baku',
        version: settings.version,
      },
    },
  );
  settings = disabled.data.settings;
  await request('PATCH', `/az/applications/${applicationId}/system/settings`, {
    token: owner.token,
    expected: [409],
    body: { currency: 'USD', version: settings.version - 1 },
  });
  await request('PATCH', `/az/applications/${applicationId}/system/profile`, {
    token: member.token,
    expected: [403],
    body: { displayName: 'Blocked', version: 1 },
  });
  await request('PATCH', `/az/applications/${applicationId}/system/settings`, {
    token: owner.token,
    body: { allowMemberProfileEditing: true, version: settings.version },
  });

  await request('GET', `/az/applications/${applicationId}/system/profile`, {
    token: outsider.token,
    expected: [404],
  });
  const sent = await request(
    'POST',
    `/az/applications/${applicationId}/system/notifications/send`,
    {
      token: owner.token,
      expected: [201],
      body: {
        title: 'Application update',
        message: 'A scoped notification.',
        audience: 'SELECTED',
        membershipIds: [memberMembership.id],
        actionUrl: '/notifications',
      },
    },
  );
  assert(sent.data.recipientCount === 1, 'Recipient count is invalid');
  const appNotifications = await request(
    'GET',
    `/az/applications/${applicationId}/system/notifications`,
    { token: member.token },
  );
  assert(
    appNotifications.data.notifications.length === 1 &&
      appNotifications.data.unreadCount === 1,
    'Application notification was not delivered',
    appNotifications.data,
  );
  const recipientId = appNotifications.data.notifications[0].recipientId;
  const platformNotifications = await request('GET', '/az/notifications', {
    token: member.token,
  });
  assert(
    platformNotifications.data.notifications.every(
      (item) => item.notificationId !== sent.data.notification.id,
    ),
    'Application notification leaked into the platform inbox',
  );

  const isolationWorkspace = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: `Application System Isolation ${runId}`,
      slug: `application-system-isolation-${runId}`,
      type: 'COMPANY',
    },
  });
  const isolationWorkspaceId = isolationWorkspace.data.workspace.id;
  state.workspaceIds.push(isolationWorkspaceId);
  const second = await request(
    'POST',
    `/az/workspaces/${isolationWorkspaceId}/applications`,
    {
      token: owner.token,
      expected: [201],
      body: {
        name: `Other System App ${runId}`,
        slug: `other-system-app-${runId}`,
        accessMode: 'SIMPLE',
      },
    },
  );
  await request(
    'PATCH',
    `/az/applications/${second.data.application.id}/system/notifications/${recipientId}/read`,
    { token: owner.token, expected: [404] },
  );
  await request(
    'PATCH',
    `/az/applications/${applicationId}/system/notifications/${recipientId}/read`,
    { token: member.token },
  );

  const memberAudit = await request(
    'GET',
    `/az/applications/${applicationId}/system/audit`,
    { token: member.token },
  );
  assert(
    memberAudit.data.visibility === 'OWN',
    'Member audit visibility invalid',
  );
  assert(
    memberAudit.data.events.every((event) => event.userId === member.id),
    'Member audit contains another actor',
  );
  const ownerAudit = await request(
    'GET',
    `/az/applications/${applicationId}/system/audit`,
    { token: owner.token },
  );
  assert(
    ownerAudit.data.visibility === 'ALL' && ownerAudit.data.appendOnly === true,
    'Owner audit contract is invalid',
  );
  assert(
    ownerAudit.data.events.some((event) => event.userId === member.id) &&
      ownerAudit.data.events.some(
        (event) => event.action === 'APPLICATION_NOTIFICATION_SENT',
      ),
    'Owner audit is missing scoped events',
  );

  const rbacWorkspace = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: `Application System RBAC ${runId}`,
      slug: `application-system-rbac-${runId}`,
      type: 'COMPANY',
    },
  });
  const rbacWorkspaceId = rbacWorkspace.data.workspace.id;
  state.workspaceIds.push(rbacWorkspaceId);
  const rbac = await request(
    'POST',
    `/az/workspaces/${rbacWorkspaceId}/applications`,
    {
      token: owner.token,
      expected: [201],
      body: {
        name: `RBAC System App ${runId}`,
        slug: `rbac-system-app-${runId}`,
        accessMode: 'RBAC',
      },
    },
  );
  const rbacId = rbac.data.application.id;
  const rbacSystemPages = await prisma.builderPage.findMany({
    where: { applicationId: rbacId, type: 'SYSTEM', deletedAt: null },
    select: { slug: true, accessPolicy: true, presentation: true },
  });
  assert(
    rbacSystemPages.length === 6,
    'RBAC system page count is invalid',
    rbacSystemPages,
  );
  for (const slug of ['users', 'roles']) {
    const page = rbacSystemPages.find((candidate) => candidate.slug === slug);
    assert(page, `RBAC ${slug} page was not materialized`);
    assert(
      page.accessPolicy?.ownerOnly === true,
      `RBAC ${slug} page must be owner-only`,
      page,
    );
    assert(
      page.presentation?.systemBinding?.resource,
      `RBAC ${slug} page has no runtime binding`,
      page,
    );
  }
  const rbacMembership = await prisma.applicationMembership.create({
    data: { applicationId: rbacId, userId: member.id, role: 'USER' },
  });
  const rbacDraft = await request('GET', `/az/applications/${rbacId}/draft`, {
    token: owner.token,
  });
  await request('POST', `/az/applications/${rbacId}/publish`, {
    token: owner.token,
    expected: [201],
    body: { expectedRevision: rbacDraft.data.draft.revision },
  });
  const ownerNavigation = await request(
    'GET',
    `/az/applications/${rbacId}/runtime/bootstrap`,
    { token: owner.token },
  );
  const memberNavigation = await request(
    'GET',
    `/az/applications/${rbacId}/runtime/bootstrap`,
    { token: member.token },
  );
  const ownerSlugs = ownerNavigation.data.panels.flatMap((panel) =>
    panel.pages.map((page) => page.slug),
  );
  const memberSlugs = memberNavigation.data.panels.flatMap((panel) =>
    panel.pages.map((page) => page.slug),
  );
  assert(
    ownerSlugs.includes('users') && ownerSlugs.includes('roles'),
    'Owner RBAC navigation is missing management pages',
    ownerSlugs,
  );
  assert(
    !memberSlugs.includes('users') &&
      !memberSlugs.includes('roles') &&
      !memberSlugs.includes('settings'),
    'Owner-only system pages leaked into member navigation',
    memberSlugs,
  );
  const rbacSettings = await request(
    'GET',
    `/az/applications/${rbacId}/system/settings`,
    { token: owner.token },
  );
  await request('PATCH', `/az/applications/${rbacId}/system/settings`, {
    token: owner.token,
    body: {
      currency: 'AZN',
      version: rbacSettings.data.settings.version,
    },
  });
  await request('PATCH', `/az/applications/${rbacId}/system/preferences`, {
    token: member.token,
    body: { locale: 'en', version: 0 },
  });
  const ownRbacAudit = await request(
    'GET',
    `/az/applications/${rbacId}/system/audit`,
    { token: member.token },
  );
  assert(
    ownRbacAudit.data.visibility === 'OWN' &&
      ownRbacAudit.data.events.every((event) => event.userId === member.id),
    'RBAC member without audit permission escaped OWN scope',
  );
  const auditPermission = await prisma.applicationPermission.findUniqueOrThrow({
    where: {
      applicationId_code: {
        applicationId: rbacId,
        code: 'system.audit.View',
      },
    },
  });
  const auditViewerRole = await prisma.applicationRole.create({
    data: {
      applicationId: rbacId,
      name: 'Audit Viewer',
      normalizedName: 'AUDIT_VIEWER',
      permissions: {
        create: { permissionId: auditPermission.id, grantedBy: owner.id },
      },
      memberships: {
        create: { membershipId: rbacMembership.id, assignedBy: owner.id },
      },
    },
  });
  assert(auditViewerRole.id, 'Audit viewer role was not created');
  const allRbacAudit = await request(
    'GET',
    `/az/applications/${rbacId}/system/audit`,
    { token: member.token },
  );
  assert(
    allRbacAudit.data.visibility === 'ALL' &&
      allRbacAudit.data.events.some((event) => event.userId === owner.id),
    'system.audit.View did not grant application-wide audit visibility',
  );

  const scopedAuditRows = await prisma.auditLog.count({
    where: { applicationId },
  });
  const scopedOutboxRows = await prisma.outboxEvent.count({
    where: {
      OR: [
        { aggregateId: sent.data.notification.id },
        { payload: { path: ['applicationId'], equals: applicationId } },
      ],
    },
  });
  assert(scopedAuditRows >= 5, 'Application audit persistence is incomplete');
  assert(scopedOutboxRows >= 5, 'Application outbox persistence is incomplete');

  console.log(
    `\nApplication system API audit passed: ${checks.length}/${checks.length}`,
  );
}

try {
  await main();
} catch (error) {
  console.error(
    `\nApplication system API audit failed: ${error instanceof Error ? error.stack : error}`,
  );
  process.exitCode = 1;
} finally {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
}
