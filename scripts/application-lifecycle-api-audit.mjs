import 'dotenv/config';
import { JwtService } from '@nestjs/jwt';
import { readFile } from 'node:fs/promises';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  ApplicationStatus,
  ApplicationSuspensionSource,
  DomainMappingStatus,
  DomainSuspensionSource,
  PrismaClient,
} from '@prisma/client';
import {
  cleanupAuditBillingAccounts,
  grantAuditPlan,
} from './lib/platform-account-audit-fixture.mjs';

const baseUrl =
  process.env.APPLICATION_LIFECYCLE_AUDIT_BASE_URL ??
  'http://127.0.0.1:3000/api';
const rootIdentifier = process.env.LOCAL_ROOT_EMAIL ?? 'root@smartweb.local';
const rootPassword = process.env.LOCAL_ROOT_PASSWORD ?? 'SmartWebRoot123!';
const runId = Date.now().toString().slice(-9);
const password = 'LifecycleAudit123!';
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
      'x-request-id': `application-lifecycle-audit-${runId}`,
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

async function registerOwner() {
  const result = await request('POST', '/az/auth/register', {
    expected: [201],
    body: {
      username: `lifecycle${runId}`,
      email: `application.lifecycle.${runId}@example.test`,
      password,
      firstName: 'Lifecycle',
      lastName: 'Audit',
    },
  });
  const userId = result.payload.data.user.id;
  state.userIds.push(userId);
  return {
    id: userId,
    token: result.payload.data.tokens.accessToken,
  };
}

async function rootSession() {
  const login = await request('POST', '/az/auth/login', {
    body: { identifier: rootIdentifier, password: rootPassword },
  });
  const root = await prisma.user.findUniqueOrThrow({
    where: { email: rootIdentifier.toLowerCase() },
    select: { id: true, tokenVersion: true, securityStamp: true },
  });
  return {
    ...root,
    token: login.payload.data.tokens.accessToken,
    sessionId: login.payload.data.tokens.sessionId,
  };
}

async function staleAccessToken(root) {
  const recentSeconds = Number(
    process.env.TWO_FACTOR_RECENT_AUTH_SECONDS ?? 600,
  );
  const iat = Math.floor(Date.now() / 1000) - recentSeconds - 30;
  return new JwtService().signAsync(
    {
      sub: root.id,
      sid: root.sessionId,
      ver: root.tokenVersion,
      sst: root.securityStamp,
      type: 'access',
      lang: 'az',
      iat,
    },
    {
      secret:
        process.env.JWT_ACCESS_SECRET ?? 'development-access-secret-do-not-use',
      expiresIn: '2h',
      issuer: process.env.JWT_ISSUER ?? 'smart-iam',
      audience: process.env.JWT_AUDIENCE ?? 'smart-web',
    },
  );
}

async function cleanup() {
  if (state.aggregateIds.length)
    await prisma.outboxEvent.deleteMany({
      where: { aggregateId: { in: state.aggregateIds } },
    });
  if (state.aggregateIds.length)
    await prisma.auditLog.deleteMany({
      where: {
        OR: [
          { applicationId: { in: state.aggregateIds } },
          { resourceId: { in: state.aggregateIds } },
        ],
      },
    });
  if (state.workspaceId)
    await prisma.workspace.deleteMany({ where: { id: state.workspaceId } });
  if (state.userIds.length) {
    await prisma.auditLog.deleteMany({
      where: { userId: { in: state.userIds } },
    });
    await prisma.loginHistory.deleteMany({
      where: { userId: { in: state.userIds } },
    });
    await cleanupAuditBillingAccounts(prisma, state.userIds);
    await prisma.user.deleteMany({ where: { id: { in: state.userIds } } });
  }
}

async function main() {
  const migrationSql = await readFile(
    new URL(
      '../prisma/migrations/20261018233000_authority_aware_application_lifecycle/migration.sql',
      import.meta.url,
    ),
    'utf8',
  );
  assert(
    migrationSql.includes('audit."resourceId" = application."id"::text'),
    'Lifecycle migration must compare AuditLog.resourceId text to Application.id with an explicit cast',
  );
  const owner = await registerOwner();
  await grantAuditPlan(prisma, owner.id);
  const root = await rootSession();

  const workspaceResult = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: `Lifecycle Audit ${runId}`,
      slug: `lifecycle-audit-${runId}`,
      type: 'PERSONAL',
    },
  });
  const workspaceId = workspaceResult.payload.data.workspace.id;
  state.workspaceId = workspaceId;
  state.aggregateIds.push(workspaceId);

  const applicationResult = await request(
    'POST',
    `/az/workspaces/${workspaceId}/applications`,
    {
      token: owner.token,
      expected: [201],
      body: {
        name: `Lifecycle ${runId}`,
        slug: `lifecycle-${runId}`,
      },
    },
  );
  let application = applicationResult.payload.data.application;
  const applicationId = application.id;
  state.aggregateIds.push(applicationId);

  const customResult = await request(
    'POST',
    `/az/applications/${applicationId}/domains`,
    {
      token: owner.token,
      expected: [201],
      body: { hostname: `custom-${runId}.example.test` },
    },
  );
  let custom = customResult.payload.data.domain;
  state.aggregateIds.push(custom.id);
  const domainStateBeforeDelete = await prisma.domainMapping.findMany({
    where: { applicationId, deletedAt: null },
    orderBy: { id: 'asc' },
    select: { id: true, status: true, version: true },
  });

  await request('DELETE', `/az/applications/${applicationId}`, {
    token: owner.token,
    body: { version: application.version },
  });
  let persistedApplication = await prisma.application.findUniqueOrThrow({
    where: { id: applicationId },
    select: { version: true, status: true, deletedAt: true },
  });
  const domainStateAfterDelete = await prisma.domainMapping.findMany({
    where: { applicationId, deletedAt: null },
    orderBy: { id: 'asc' },
    select: { id: true, status: true, version: true },
  });
  assert(
    JSON.stringify(domainStateAfterDelete) ===
      JSON.stringify(domainStateBeforeDelete),
    'Application delete mutated intrinsic domain state',
  );
  const restored = await request(
    'POST',
    `/az/applications/${applicationId}/restore`,
    {
      token: owner.token,
      body: { version: persistedApplication.version },
    },
  );
  application = restored.payload.data.application;
  const domainStateAfterRestore = await prisma.domainMapping.findMany({
    where: { applicationId, deletedAt: null },
    orderBy: { id: 'asc' },
    select: { id: true, status: true, version: true },
  });
  assert(
    application.status === ApplicationStatus.DRAFT_ONLY &&
      JSON.stringify(domainStateAfterRestore) ===
        JSON.stringify(domainStateBeforeDelete),
    'Restore did not preserve exact application/domain state',
  );

  const staleRootToken = await staleAccessToken(root);
  const recentAuth = await request(
    'POST',
    `/az/platform/applications/${applicationId}/suspend`,
    {
      token: staleRootToken,
      expected: [401],
      body: { version: application.version, reasonCode: 'SECURITY_REVIEW' },
    },
  );
  assert(
    recentAuth.payload.code === 'AUTH_RECENT_LOGIN_REQUIRED',
    'Platform lifecycle did not enforce recent authentication',
    recentAuth.payload,
  );

  await request('POST', `/az/platform/applications/${applicationId}/suspend`, {
    token: root.token,
    expected: [409],
    body: {
      version: application.version - 1,
      reasonCode: 'SECURITY_REVIEW',
    },
  });
  const suspendedResult = await request(
    'POST',
    `/az/platform/applications/${applicationId}/suspend`,
    {
      token: root.token,
      body: { version: application.version, reasonCode: 'SECURITY_REVIEW' },
    },
  );
  application = suspendedResult.payload.data.application;
  assert(
    application.status === ApplicationStatus.SUSPENDED &&
      application.suspensionSource ===
        ApplicationSuspensionSource.PLATFORM_OPERATOR,
    'Platform suspension metadata is invalid',
  );

  await request('PATCH', `/az/applications/${applicationId}`, {
    token: owner.token,
    expected: [400],
    body: { version: application.version, status: ApplicationStatus.ACTIVE },
  });
  const draft = await request(
    'GET',
    `/az/applications/${applicationId}/draft`,
    { token: owner.token },
  );
  await request('POST', `/az/applications/${applicationId}/publish`, {
    token: owner.token,
    expected: [409],
    body: { expectedRevision: draft.payload.data.draft.revision },
  });
  await request('DELETE', `/az/applications/${applicationId}`, {
    token: owner.token,
    expected: [409],
    body: { version: application.version },
  });
  persistedApplication = await prisma.application.findUniqueOrThrow({
    where: { id: applicationId },
    select: { status: true, version: true },
  });
  assert(
    persistedApplication.status === ApplicationStatus.SUSPENDED,
    'Tenant mutation cleared a platform application suspension',
  );

  await request(
    'POST',
    `/az/platform/applications/${applicationId}/reactivate`,
    {
      token: root.token,
      expected: [409],
      body: { version: persistedApplication.version - 1 },
    },
  );
  await prisma.application.update({
    where: { id: applicationId },
    data: { suspensionSource: ApplicationSuspensionSource.SECURITY },
  });
  await request(
    'POST',
    `/az/platform/applications/${applicationId}/reactivate`,
    {
      token: root.token,
      expected: [409],
      body: { version: persistedApplication.version },
    },
  );
  await prisma.application.update({
    where: { id: applicationId },
    data: {
      suspensionSource: ApplicationSuspensionSource.PLATFORM_OPERATOR,
    },
  });
  const reactivated = await request(
    'POST',
    `/az/platform/applications/${applicationId}/reactivate`,
    {
      token: root.token,
      body: { version: persistedApplication.version },
    },
  );
  application = reactivated.payload.data.application;
  assert(
    application.status === ApplicationStatus.DRAFT_ONLY,
    'Application did not reactivate to its exact prior state',
  );

  await request('POST', `/az/platform/domains/${custom.id}/suspend`, {
    token: root.token,
    expected: [409],
    body: { version: custom.version + 1, reasonCode: 'SECURITY_REVIEW' },
  });
  const domainSuspended = await request(
    'POST',
    `/az/platform/domains/${custom.id}/suspend`,
    {
      token: root.token,
      body: { version: custom.version, reasonCode: 'SECURITY_REVIEW' },
    },
  );
  custom = domainSuspended.payload.data.domain;
  await request(
    'POST',
    `/az/applications/${applicationId}/domains/${custom.id}/challenge`,
    {
      token: owner.token,
      expected: [409],
      body: { version: custom.version },
    },
  );
  await request(
    'DELETE',
    `/az/applications/${applicationId}/domains/${custom.id}`,
    {
      token: owner.token,
      expected: [409],
      body: { version: custom.version },
    },
  );
  await prisma.domainMapping.update({
    where: { id: custom.id },
    data: { suspensionSource: DomainSuspensionSource.SECURITY },
  });
  await request('POST', `/az/platform/domains/${custom.id}/reactivate`, {
    token: root.token,
    expected: [409],
    body: { version: custom.version },
  });
  await prisma.domainMapping.update({
    where: { id: custom.id },
    data: { suspensionSource: DomainSuspensionSource.PLATFORM_OPERATOR },
  });
  const domainReactivated = await request(
    'POST',
    `/az/platform/domains/${custom.id}/reactivate`,
    { token: root.token, body: { version: custom.version } },
  );
  custom = domainReactivated.payload.data.domain;
  assert(
    custom.status === DomainMappingStatus.PENDING_VERIFICATION &&
      custom.verifiedAt === null,
    'Unverified custom domain was incorrectly activated',
    { status: custom.status, verified: custom.verifiedAt !== null },
  );
  await request(
    'PATCH',
    `/az/applications/${applicationId}/domains/${custom.id}`,
    {
      token: owner.token,
      expected: [409],
      body: { version: custom.version, isPrimary: true },
    },
  );

  const auditCount = await prisma.auditLog.count({
    where: {
      applicationId,
      action: {
        in: [
          'APPLICATION_DELETED',
          'APPLICATION_RESTORED',
          'APPLICATION_PLATFORM_SUSPENDED',
          'APPLICATION_PLATFORM_REACTIVATED',
          'DOMAIN_PLATFORM_SUSPENDED',
          'DOMAIN_PLATFORM_REACTIVATED',
        ],
      },
    },
  });
  const outboxCount = await prisma.outboxEvent.count({
    where: { aggregateId: { in: [applicationId, custom.id] } },
  });
  assert(auditCount >= 6, 'Lifecycle audit coverage is incomplete', {
    auditCount,
  });
  assert(outboxCount >= 6, 'Lifecycle outbox coverage is incomplete', {
    outboxCount,
  });

  console.log(
    `Application lifecycle API audit passed: ${checks.length} HTTP checks.`,
  );
}

try {
  await main();
} finally {
  await cleanup();
  await prisma.$disconnect();
}
