import 'dotenv/config';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { cleanupAuditBillingAccounts } from './lib/platform-account-audit-fixture.mjs';

const baseUrl =
  process.env.PREVIEW_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api';
const runId = Date.now().toString().slice(-9);
const password = 'PreviewAudit123!';
const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString:
      process.env.DATABASE_URL ??
      'postgresql://postgres:1234@127.0.0.1:5433/smart_back',
  }),
});
const state = { users: [], workspaceId: null, aggregateIds: [] };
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
      'x-request-id': `preview-audit-${runId}`,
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
  return { status: response.status, payload, headers: response.headers };
}

async function register(label) {
  const result = await request('POST', '/az/auth/register', {
    expected: [201],
    body: {
      username: `preview${label}${runId}`,
      email: `preview.${label}.${runId}@example.test`,
      password,
    },
  });
  const user = result.payload.data.user;
  state.users.push(user.id);
  state.aggregateIds.push(user.id, result.payload.data.tokens.sessionId);
  return { id: user.id, token: result.payload.data.tokens.accessToken };
}

async function cleanup() {
  if (state.workspaceId)
    await prisma.workspace.deleteMany({ where: { id: state.workspaceId } });
  const ids = [...new Set([...state.aggregateIds, ...state.users])];
  if (ids.length) {
    await prisma.outboxEvent.deleteMany({
      where: { aggregateId: { in: ids } },
    });
    await prisma.auditLog.deleteMany({
      where: { userId: { in: state.users } },
    });
  }
  await cleanupAuditBillingAccounts(prisma, state.users);
  if (state.users.length)
    await prisma.user.deleteMany({ where: { id: { in: state.users } } });
}

async function main() {
  const owner = await register('owner');
  const outsider = await register('outsider');
  const workspace = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: `Preview Audit ${runId}`,
      slug: `preview-audit-${runId}`,
      type: 'PERSONAL',
    },
  });
  state.workspaceId = workspace.payload.data.workspace.id;
  state.aggregateIds.push(state.workspaceId);
  const app = await request(
    'POST',
    `/az/workspaces/${state.workspaceId}/applications`,
    {
      token: owner.token,
      expected: [201],
      body: {
        name: `Preview Studio ${runId}`,
        slug: `preview-studio-${runId}`,
      },
    },
  );
  const applicationId = app.payload.data.application.id;
  const panel = app.payload.data.application.panels[0];
  state.aggregateIds.push(applicationId, panel.id);
  const modelResult = await request(
    'POST',
    `/az/applications/${applicationId}/models`,
    {
      token: owner.token,
      expected: [201],
      body: {
        key: 'product',
        name: 'Product',
        pluralName: 'Products',
        fields: [
          {
            key: 'name',
            label: 'Name',
            type: 'TEXT',
            required: true,
            searchable: true,
            sortable: true,
          },
          {
            key: 'price',
            label: 'Price',
            type: 'CURRENCY',
            indexed: true,
            sortable: true,
          },
        ],
      },
    },
  );
  const model = modelResult.payload.data.model;
  state.aggregateIds.push(model.id, ...model.fields.map(({ id }) => id));

  const templates = await request(
    'GET',
    `/az/applications/${applicationId}/page-templates`,
    {
      token: owner.token,
    },
  );
  assert(
    templates.payload.data.templates.length === 4,
    'Template registry must expose four templates',
  );
  assert(
    templates.payload.data.templates.every(({ version }) => version === 1),
    'Every template must be explicitly versioned',
  );
  await request('GET', `/az/applications/${applicationId}/page-templates`, {
    token: outsider.token,
    expected: [404],
  });
  await request(
    'POST',
    `/az/applications/${applicationId}/pages/from-template`,
    {
      token: owner.token,
      expected: [400],
      body: {
        templateKey: 'crud-management',
        panelId: panel.id,
        name: 'Missing model',
      },
    },
  );
  await request(
    'POST',
    `/az/applications/${applicationId}/pages/from-template`,
    {
      token: owner.token,
      expected: [400],
      body: {
        templateKey: 'not-supported',
        panelId: panel.id,
        name: 'Unknown template',
      },
    },
  );
  await request(
    'POST',
    `/az/applications/${applicationId}/pages/from-template`,
    {
      token: owner.token,
      expected: [404],
      body: {
        templateKey: 'data-table',
        panelId: randomUUID(),
        modelId: model.id,
        name: 'Wrong panel',
      },
    },
  );

  const applied = await request(
    'POST',
    `/az/applications/${applicationId}/pages/from-template`,
    {
      token: owner.token,
      expected: [201],
      body: {
        templateKey: 'crud-management',
        panelId: panel.id,
        modelId: model.id,
        name: 'Products management',
        slug: 'products-management',
      },
    },
  );
  const page = applied.payload.data.page;
  state.aggregateIds.push(page.id, ...page.components.map(({ id }) => id));
  assert(
    page.components.length === 2,
    'CRUD template must materialize table and form',
  );
  assert(
    page.presentation.template.key === 'crud-management' &&
      page.presentation.template.version === 1,
    'Template provenance was not persisted',
  );

  const concurrent = await Promise.all(
    [1, 2].map(() =>
      request('POST', `/az/applications/${applicationId}/pages/from-template`, {
        token: owner.token,
        expected: [201, 409],
        body: {
          templateKey: 'blank',
          panelId: panel.id,
          name: 'Concurrent template',
          slug: 'concurrent-template',
        },
      }),
    ),
  );
  assert(
    concurrent.filter(({ status }) => status === 201).length === 1 &&
      concurrent.filter(({ status }) => status === 409).length === 1,
    'Concurrent template apply must produce exactly one winner',
  );
  const concurrentPage = concurrent.find(({ status }) => status === 201).payload
    .data.page;
  state.aggregateIds.push(concurrentPage.id);

  const createdToken = await request(
    'POST',
    `/az/applications/${applicationId}/preview-tokens`,
    {
      token: owner.token,
      expected: [201],
      body: { ttlSeconds: 300 },
    },
  );
  const preview = createdToken.payload.data.previewToken;
  state.aggregateIds.push(preview.id);
  assert(
    /^[A-Za-z0-9_-]{43}$/.test(preview.token),
    'Raw preview token has invalid entropy/format',
  );
  const stored = await prisma.previewToken.findUnique({
    where: { id: preview.id },
  });
  assert(stored, 'Preview token row was not stored');
  assert(
    stored.tokenHash !== preview.token,
    'Raw preview token must never be persisted',
  );
  assert(
    stored.tokenHash ===
      createHash('sha256').update(preview.token).digest('hex'),
    'Stored preview token hash is invalid',
  );

  const tokenList = await request(
    'GET',
    `/az/applications/${applicationId}/preview-tokens`,
    {
      token: owner.token,
    },
  );
  assert(
    tokenList.payload.data.tokens.every(
      (item) => !('token' in item) && !('tokenHash' in item),
    ),
    'Preview token list leaked token material',
  );
  await request('GET', `/az/applications/${applicationId}/preview-tokens`, {
    token: outsider.token,
    expected: [404],
  });

  const bootstrap = await request(
    'GET',
    `/az/preview/${preview.token}/bootstrap`,
  );
  assert(
    bootstrap.payload.data.preview.draftRevision === preview.draftRevision,
    'Preview revision mismatch',
  );
  assert(
    bootstrap.payload.data.panels.length === 1,
    'Preview bootstrap panel navigation is invalid',
  );
  assert(
    bootstrap.headers.get('cache-control')?.includes('no-store') &&
      bootstrap.headers.get('x-robots-tag')?.includes('noindex'),
    'Preview security headers are missing',
  );
  await request('GET', `/az/preview/${'x'.repeat(43)}/bootstrap`, {
    expected: [404],
  });

  const runtimePage = await request(
    'GET',
    `/az/preview/${preview.token}/panels/${panel.slug}/pages/${page.slug}`,
  );
  assert(
    runtimePage.payload.data.page.components.length === 2,
    'Preview page component tree is incomplete',
  );
  assert(
    runtimePage.payload.data.models.length === 1,
    'Preview page model schema is incomplete',
  );
  assert(
    runtimePage.payload.data.records.length === 0,
    'Schema-only preview leaked application records',
  );
  await request(
    'GET',
    `/az/preview/${preview.token}/panels/${panel.slug}/pages/missing`,
    {
      expected: [404],
    },
  );

  const currentPage = await request(
    'GET',
    `/az/applications/${applicationId}/pages/${page.id}`,
    {
      token: owner.token,
    },
  );
  await request('PATCH', `/az/applications/${applicationId}/pages/${page.id}`, {
    token: owner.token,
    body: {
      name: 'Products workspace',
      version: currentPage.payload.data.page.version,
    },
  });
  await request('GET', `/az/preview/${preview.token}/bootstrap`, {
    expected: [409],
  });

  const revokedResult = await request(
    'POST',
    `/az/applications/${applicationId}/preview-tokens`,
    {
      token: owner.token,
      expected: [201],
      body: { ttlSeconds: 300 },
    },
  );
  const revoked = revokedResult.payload.data.previewToken;
  state.aggregateIds.push(revoked.id);
  await request(
    'DELETE',
    `/az/applications/${applicationId}/preview-tokens/${revoked.id}`,
    {
      token: outsider.token,
      expected: [404],
    },
  );
  await request(
    'DELETE',
    `/az/applications/${applicationId}/preview-tokens/${revoked.id}`,
    {
      token: owner.token,
    },
  );
  await request('GET', `/az/preview/${revoked.token}/bootstrap`, {
    expected: [410],
  });

  const expiredResult = await request(
    'POST',
    `/az/applications/${applicationId}/preview-tokens`,
    {
      token: owner.token,
      expected: [201],
      body: { ttlSeconds: 60 },
    },
  );
  const expired = expiredResult.payload.data.previewToken;
  state.aggregateIds.push(expired.id);
  await prisma.previewToken.update({
    where: { id: expired.id },
    data: { expiresAt: new Date(Date.now() - 1_000) },
  });
  await request('GET', `/az/preview/${expired.token}/bootstrap`, {
    expected: [410],
  });

  const events = await prisma.outboxEvent.count({
    where: {
      aggregateId: { in: [page.id, preview.id, revoked.id] },
      eventType: {
        in: [
          'builder.page.template-applied.v1',
          'builder.preview-token.created.v1',
          'builder.preview-token.revoked.v1',
        ],
      },
    },
  });
  assert(events >= 3, 'Template/preview outbox events were not persisted');

  console.log(
    `\nPage templates + preview API audit passed: ${checks.length}/${checks.length}`,
  );
}

try {
  await main();
} catch (error) {
  console.error(
    `\nPage templates + preview API audit failed: ${error instanceof Error ? error.stack : error}`,
  );
  process.exitCode = 1;
} finally {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
}
