import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { request as httpRequest } from 'node:http';
import {
  cleanupAuditBillingAccounts,
  grantAuditPlan,
} from './lib/platform-account-audit-fixture.mjs';

const baseUrl =
  process.env.HOSTED_RUNTIME_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api';
const platformBaseDomain =
  process.env.PLATFORM_BASE_DOMAIN?.trim().toLowerCase() || 'localhost';
const runId = Date.now().toString().slice(-9);
const password = 'HostedRuntime123!';
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
const state = { users: [], workspaceIds: [] };
const checks = [];

function assert(condition, message, details) {
  if (!condition)
    throw new Error(
      `${message}${details ? `: ${JSON.stringify(details)}` : ''}`,
    );
}

async function request(
  method,
  path,
  { token, body, host, expected = [200] } = {},
) {
  const serialized = body ? JSON.stringify(body) : undefined;
  const target = new URL(`${baseUrl}${path}`);
  const response = await new Promise((resolve, reject) => {
    const outgoing = httpRequest(
      target,
      {
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(serialized
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(serialized),
              }
            : {}),
          ...(host ? { Host: host } : {}),
          'x-request-id': `hosted-audit-${runId}`,
        },
      },
      (incoming) => {
        const chunks = [];
        incoming.on('data', (chunk) => chunks.push(chunk));
        incoming.on('end', () =>
          resolve({
            status: incoming.statusCode ?? 0,
            payload: JSON.parse(Buffer.concat(chunks).toString('utf8')),
          }),
        );
      },
    );
    outgoing.on('error', reject);
    if (serialized) outgoing.write(serialized);
    outgoing.end();
  });
  const { status, payload } = response;
  const passed = expected.includes(status);
  checks.push({ method, path, status, passed });
  console.log(
    `${passed ? 'PASS' : 'FAIL'} ${method.padEnd(6)} ${String(status).padEnd(3)} ${path} host=${host ?? '-'}`,
  );
  assert(passed, `Unexpected HTTP status for ${method} ${path}`, payload);
  return { status, payload };
}

async function register(label) {
  const result = await request('POST', '/az/auth/register', {
    expected: [201],
    body: {
      username: `hosted${label}${runId}`,
      email: `hosted.${label}.${runId}@example.test`,
      password,
    },
  });
  state.users.push(result.payload.data.user.id);
  return {
    id: result.payload.data.user.id,
    token: result.payload.data.tokens.accessToken,
  };
}

async function workspace(user, suffix) {
  const result = await request('POST', '/az/workspaces', {
    token: user.token,
    expected: [201],
    body: {
      name: `Hosted ${suffix}`,
      slug: `hosted-workspace-${suffix}-${runId}`,
      type: 'COMPANY',
    },
  });
  const id = result.payload.data.workspace.id;
  state.workspaceIds.push(id);
  return id;
}

async function application(user, workspaceId, slug, visibility) {
  return request('POST', `/az/workspaces/${workspaceId}/applications`, {
    token: user.token,
    expected: [201],
    body: { name: slug, slug, visibility, panelName: 'Main' },
  });
}

async function publish(user, applicationId) {
  const draft = await request(
    'GET',
    `/az/applications/${applicationId}/draft`,
    { token: user.token },
  );
  await request('POST', `/az/applications/${applicationId}/publish`, {
    token: user.token,
    expected: [201],
    body: {
      expectedRevision: draft.payload.data.draft.revision,
    },
  });
}

async function cleanup() {
  if (state.workspaceIds.length)
    await prisma.workspace.deleteMany({
      where: { id: { in: state.workspaceIds } },
    });
  if (state.users.length) {
    await prisma.auditLog.deleteMany({
      where: { userId: { in: state.users } },
    });
    await prisma.loginHistory.deleteMany({
      where: { userId: { in: state.users } },
    });
    await cleanupAuditBillingAccounts(prisma, state.users);
    await prisma.user.deleteMany({ where: { id: { in: state.users } } });
  }
}

async function main() {
  const owner = await register('owner');
  await grantAuditPlan(prisma, owner.id);
  const outsider = await register('outsider');
  const ownerWorkspace = await workspace(owner, 'owner');
  const slug = `public-${runId}`;
  const host = `${slug}.${platformBaseDomain}`;
  const publicResult = await application(owner, ownerWorkspace, slug, 'PUBLIC');
  const publicId = publicResult.payload.data.application.id;
  const mapping = await prisma.domainMapping.findFirst({
    where: { hostname: host, deletedAt: null },
  });
  assert(
    mapping?.applicationId === publicId && mapping.isPrimary,
    'Platform domain was not reserved',
  );
  const domains = await request('GET', `/az/applications/${publicId}/domains`, {
    token: owner.token,
  });
  assert(
    domains.payload.data.domains[0]?.hostname === host,
    'Domain registry response is invalid',
  );

  await request('GET', '/az/runtime/bootstrap', { host, expected: [404] });
  await publish(owner, publicId);
  const publishedState = await prisma.domainMapping.findFirst({
    where: { hostname: host, deletedAt: null },
    include: { application: true },
  });
  assert(
    publishedState?.status === 'ACTIVE' &&
      publishedState.application.status === 'ACTIVE' &&
      publishedState.application.publishedVersion === 1,
    'Published domain state is inconsistent',
    publishedState,
  );
  const context = await request('GET', '/az/runtime/context', { host });
  assert(
    context.payload.data.application.id === publicId &&
      context.payload.data.application.name === slug &&
      context.payload.data.domain.hostname === host,
    'Hosted application context is invalid',
    context.payload,
  );
  const publicBootstrap = await request('GET', '/az/runtime/bootstrap', {
    host,
  });
  assert(
    publicBootstrap.payload.data.application.id === publicId,
    'Host resolved wrong application',
  );
  assert(
    publicBootstrap.payload.data.domain.hostname === host,
    'Canonical domain is missing',
  );
  await request('GET', '/az/runtime/bootstrap', { host: `${host}:3322` });
  await request('GET', '/az/runtime/panels/main/pages/home', { host });
  await request('GET', '/az/runtime/bootstrap', {
    host: `unknown-${runId}.${platformBaseDomain}`,
    expected: [404],
  });
  await request('GET', '/az/runtime/bootstrap', {
    host: `${host},evil.example`,
    expected: [404],
  });
  await request('GET', '/az/runtime/bootstrap', {
    host,
    token: 'invalid-access-token',
    expected: [401],
  });

  const privateSlug = `private-${runId}`;
  const privateHost = `${privateSlug}.${platformBaseDomain}`;
  const privateWorkspace = await workspace(owner, 'private');
  const privateResult = await application(
    owner,
    privateWorkspace,
    privateSlug,
    'PRIVATE',
  );
  const privateId = privateResult.payload.data.application.id;
  await publish(owner, privateId);
  await request('GET', '/az/runtime/bootstrap', {
    host: privateHost,
    expected: [404],
  });
  await request('GET', '/az/runtime/bootstrap', {
    host: privateHost,
    token: outsider.token,
    expected: [404],
  });
  await request('GET', '/az/runtime/bootstrap', {
    host: privateHost,
    token: owner.token,
  });

  const outsiderWorkspace = await workspace(outsider, 'outsider');
  const collisionResult = await request(
    'POST',
    `/az/workspaces/${outsiderWorkspace}/applications`,
    {
      token: outsider.token,
      expected: [201],
      body: {
        name: 'collision',
        slug,
        visibility: 'PUBLIC',
        panelName: 'Main',
      },
    },
  );
  const collisionApplication = collisionResult.payload.data.application;
  assert(
    collisionApplication.slug !== slug &&
      collisionApplication.slug.startsWith(`${slug}-`),
    'Global application slug collision was not resolved with a suffix',
    collisionApplication,
  );
  const originalMapping = await prisma.domainMapping.findFirst({
    where: { hostname: host, deletedAt: null },
  });
  assert(
    originalMapping?.applicationId === publicId,
    'Slug collision replaced the existing platform domain reservation',
    originalMapping,
  );

  await prisma.domainMapping.update({
    where: { id: mapping.id },
    data: { status: 'SUSPENDED' },
  });
  await request('GET', '/az/runtime/bootstrap', { host, expected: [404] });
  console.log(
    `\nHosted runtime API audit passed: ${checks.length}/${checks.length}`,
  );
}

try {
  await main();
} catch (error) {
  console.error(
    `\nHosted runtime API audit failed: ${error instanceof Error ? error.stack : error}`,
  );
  process.exitCode = 1;
} finally {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
}
