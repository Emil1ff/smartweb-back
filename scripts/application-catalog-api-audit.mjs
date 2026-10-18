import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import {
  cleanupAuditBillingAccounts,
  grantAuditPlan,
} from './lib/platform-account-audit-fixture.mjs';

const baseUrl =
  process.env.APPLICATION_CATALOG_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api';
const runId = Date.now().toString().slice(-9);
const password = 'ApplicationCatalog123!';
const rootIdentifier = process.env.LOCAL_ROOT_EMAIL ?? 'root@smartweb.local';
const rootPassword = process.env.LOCAL_ROOT_PASSWORD ?? 'SmartWebRoot123!';
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
const state = {
  userIds: [],
  workspaceIds: [],
  catalogIds: [],
};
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
      'x-request-id': `application-catalog-audit-${runId}`,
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

async function loginRoot() {
  const result = await request('POST', '/az/auth/login', {
    body: { identifier: rootIdentifier, password: rootPassword },
  });
  return result.data.tokens.accessToken;
}

async function register() {
  const result = await request('POST', '/az/auth/register', {
    expected: [201],
    body: {
      username: `appcatalog${runId}`,
      email: `appcatalog.${runId}@example.test`,
      password,
    },
  });
  state.userIds.push(result.data.user.id);
  return { id: result.data.user.id, token: result.data.tokens.accessToken };
}

const customThemeTokens = {
  colors: {
    primary: '#2563EB',
    secondary: '#7C3AED',
    background: '#F9FAFB',
    surface: '#FFFFFF',
    text: '#111827',
    muted: '#6B7280',
    danger: '#B91C1C',
    success: '#15803D',
  },
  typography: {
    fontFamily: 'Inter, sans-serif',
    headingFontFamily: 'Inter, sans-serif',
    baseSize: 15,
  },
  shape: { radius: 8 },
};

const customTemplateDefinition = {
  schemaVersion: 1,
  models: [
    {
      key: 'note',
      name: 'Note',
      pluralName: 'Notes',
      ownershipMode: 'OWNER',
      fields: [
        {
          key: 'title',
          label: 'Title',
          type: 'TEXT',
          required: true,
          searchable: true,
        },
      ],
    },
  ],
  pages: [
    {
      key: 'notes',
      name: 'Notes',
      slug: 'notes',
      type: 'DATA_TABLE',
      template: 'data-table',
      modelKey: 'note',
    },
  ],
};

async function cleanup() {
  const appIds = state.workspaceIds.length
    ? (
        await prisma.application.findMany({
          where: { workspaceId: { in: state.workspaceIds } },
          select: { id: true },
        })
      ).map(({ id }) => id)
    : [];
  if (appIds.length)
    await prisma.outboxEvent.deleteMany({
      where: {
        OR: appIds.map((id) => ({
          payload: { path: ['applicationId'], equals: id },
        })),
      },
    });
  if (state.workspaceIds.length)
    await prisma.workspace.deleteMany({
      where: { id: { in: state.workspaceIds } },
    });
  if (state.catalogIds.length) {
    await prisma.outboxEvent.deleteMany({
      where: { aggregateId: { in: state.catalogIds } },
    });
    await prisma.auditLog.deleteMany({
      where: { resourceId: { in: state.catalogIds } },
    });
    await prisma.applicationTemplate.deleteMany({
      where: { id: { in: state.catalogIds } },
    });
    await prisma.applicationTheme.deleteMany({
      where: { id: { in: state.catalogIds } },
    });
  }
  if (state.userIds.length) {
    await prisma.auditLog.deleteMany({
      where: { userId: { in: state.userIds } },
    });
    await cleanupAuditBillingAccounts(prisma, state.userIds);
    await prisma.user.deleteMany({ where: { id: { in: state.userIds } } });
  }
}

async function main() {
  const rootToken = await loginRoot();
  const customer = await register();
  await grantAuditPlan(prisma, customer.id);
  const catalog = await request('GET', '/az/application-catalog', {
    token: customer.token,
  });
  assert(
    catalog.data.contractVersion === 1,
    'Catalog contract version is invalid',
  );
  assert(
    ['blank', 'operations-dashboard'].every((key) =>
      catalog.data.templates.some((item) => item.key === key),
    ),
    'Built-in templates are missing',
  );
  assert(
    ['smart-light', 'midnight'].every((key) =>
      catalog.data.themes.some((item) => item.key === key),
    ),
    'Built-in themes are missing',
  );
  await request('POST', '/az/application-catalog/themes', {
    token: customer.token,
    expected: [403],
    body: {
      key: `forbidden-${runId}`,
      name: 'Forbidden',
      tokens: customThemeTokens,
    },
  });

  const customTheme = await request('POST', '/az/application-catalog/themes', {
    token: rootToken,
    expected: [201],
    body: {
      key: `audit-theme-${runId}`,
      name: 'Audit theme',
      tokens: customThemeTokens,
    },
  });
  state.catalogIds.push(customTheme.data.theme.id);
  await request('POST', '/az/application-catalog/themes', {
    token: rootToken,
    expected: [400],
    body: {
      key: `bad-theme-${runId}`,
      name: 'Bad theme',
      tokens: {
        ...customThemeTokens,
        colors: { ...customThemeTokens.colors, primary: 'blue' },
      },
    },
  });
  await request('PATCH', '/az/application-catalog/themes/smart-light', {
    token: rootToken,
    expected: [403],
    body: { name: 'Changed', version: 1 },
  });
  const updatedTheme = await request(
    'PATCH',
    `/az/application-catalog/themes/${customTheme.data.theme.key}`,
    {
      token: rootToken,
      body: { name: 'Audit theme updated', version: 1 },
    },
  );
  await request(
    'PATCH',
    `/az/application-catalog/themes/${customTheme.data.theme.key}`,
    {
      token: rootToken,
      expected: [409],
      body: { name: 'Stale', version: 1 },
    },
  );
  assert(
    updatedTheme.data.theme.version === 2,
    'Theme version did not advance',
  );

  const customTemplate = await request(
    'POST',
    '/az/application-catalog/templates',
    {
      token: rootToken,
      expected: [201],
      body: {
        key: `audit-template-${runId}`,
        name: 'Audit template',
        category: 'audit',
        definition: customTemplateDefinition,
      },
    },
  );
  state.catalogIds.push(customTemplate.data.template.id);
  await request('POST', '/az/application-catalog/templates', {
    token: rootToken,
    expected: [409],
    body: {
      key: customTemplate.data.template.key,
      name: 'Duplicate',
      definition: customTemplateDefinition,
    },
  });
  await request('POST', '/az/application-catalog/templates', {
    token: rootToken,
    expected: [400],
    body: {
      key: `reserved-${runId}`,
      name: 'Reserved field',
      definition: {
        schemaVersion: 1,
        models: [
          {
            key: 'bad',
            name: 'Bad',
            pluralName: 'Bad',
            fields: [{ key: 'id', label: 'ID', type: 'TEXT' }],
          },
        ],
        pages: [],
      },
    },
  });

  const workspace = await request('POST', '/az/workspaces', {
    token: customer.token,
    expected: [201],
    body: {
      name: `Catalog Workspace ${runId}`,
      slug: `catalog-workspace-${runId}`,
      type: 'PERSONAL',
    },
  });
  const operationsWorkspaceId = workspace.data.workspace.id;
  state.workspaceIds.push(operationsWorkspaceId);
  await request(
    'POST',
    `/az/workspaces/${operationsWorkspaceId}/applications`,
    {
      token: customer.token,
      expected: [404],
      body: {
        name: 'Unknown template',
        slug: `unknown-template-${runId}`,
        templateKey: `missing-${runId}`,
      },
    },
  );
  await request(
    'POST',
    `/az/workspaces/${operationsWorkspaceId}/applications`,
    {
      token: customer.token,
      expected: [400],
      body: {
        name: 'Invalid overrides',
        slug: `invalid-overrides-${runId}`,
        theme: { colors: { primary: 'red' } },
      },
    },
  );
  const failedRows = await prisma.application.count({
    where: { workspaceId: operationsWorkspaceId },
  });
  assert(
    failedRows === 0,
    'Failed catalog selection left a partial application',
  );

  const operations = await request(
    'POST',
    `/az/workspaces/${operationsWorkspaceId}/applications`,
    {
      token: customer.token,
      expected: [201],
      body: {
        name: `Operations ${runId}`,
        slug: `operations-${runId}`,
        templateKey: 'operations-dashboard',
        themeKey: 'midnight',
        theme: { colors: { primary: '#123456' } },
        accessMode: 'RBAC',
      },
    },
  );
  const operationsId = operations.data.application.id;
  const aggregate = await prisma.application.findUniqueOrThrow({
    where: { id: operationsId },
    include: {
      models: { include: { fields: true } },
      pages: { include: { components: true } },
      accessPermissions: true,
    },
  });
  assert(
    aggregate.templateKey === 'operations-dashboard' &&
      aggregate.templateVersion === 1 &&
      aggregate.themeKey === 'midnight' &&
      aggregate.themeVersion === 1,
    'Application catalog snapshot identity is invalid',
  );
  assert(
    aggregate.theme.colors.primary === '#123456',
    'Theme override was not merged',
  );
  assert(
    aggregate.models.length === 2,
    'Template models were not materialized',
  );
  assert(
    aggregate.models.every(
      (model) => model.fields.filter((field) => field.isSystem).length === 6,
    ),
    'Template model system fields are incomplete',
  );
  assert(
    aggregate.pages.length === 10,
    'RBAC template/system page count is invalid',
  );
  assert(
    aggregate.pages.reduce((sum, page) => sum + page.components.length, 0) ===
      6,
    'Template component count is invalid',
  );
  assert(
    aggregate.accessPermissions.length === 11,
    'RBAC permissions were not generated for template models',
  );
  const templateValidation = await request(
    'POST',
    `/az/applications/${operationsId}/publish/validate`,
    { token: customer.token, expected: [201] },
  );
  assert(
    templateValidation.data.valid === true,
    'Materialized built-in template failed publish validation',
    templateValidation.data.issues,
  );
  const operationsDraft = await request(
    'GET',
    `/az/applications/${operationsId}/draft`,
    { token: customer.token },
  );
  await request('POST', `/az/applications/${operationsId}/publish`, {
    token: customer.token,
    expected: [201],
    body: { expectedRevision: operationsDraft.data.draft.revision },
  });

  const customWorkspace = await request('POST', '/az/workspaces', {
    token: customer.token,
    expected: [201],
    body: {
      name: `Custom Catalog Workspace ${runId}`,
      slug: `custom-catalog-workspace-${runId}`,
      type: 'COMPANY',
    },
  });
  const customWorkspaceId = customWorkspace.data.workspace.id;
  state.workspaceIds.push(customWorkspaceId);
  const customApp = await request(
    'POST',
    `/az/workspaces/${customWorkspaceId}/applications`,
    {
      token: customer.token,
      expected: [201],
      body: {
        name: `Custom Catalog ${runId}`,
        slug: `custom-catalog-${runId}`,
        templateKey: customTemplate.data.template.key,
        themeKey: customTheme.data.theme.key,
      },
    },
  );
  const customCounts = await prisma.application.findUniqueOrThrow({
    where: { id: customApp.data.application.id },
    select: {
      templateVersion: true,
      themeVersion: true,
      _count: { select: { models: true, pages: true, components: true } },
    },
  });
  assert(
    customCounts.templateVersion === 1 &&
      customCounts.themeVersion === 2 &&
      customCounts._count.models === 1 &&
      customCounts._count.pages === 6 &&
      customCounts._count.components === 1,
    'Custom registry selection was not snapshotted/materialized',
    customCounts,
  );
  const switchedTheme = await request(
    'PATCH',
    `/az/applications/${customApp.data.application.id}`,
    {
      token: customer.token,
      body: {
        themeKey: 'midnight',
        theme: { shape: { radius: 20 } },
        version: customApp.data.application.version,
      },
    },
  );
  assert(
    switchedTheme.data.application.themeKey === 'midnight' &&
      switchedTheme.data.application.theme.shape.radius === 20,
    'Application theme switch/override did not produce a new snapshot',
  );
  await request('PATCH', `/az/applications/${customApp.data.application.id}`, {
    token: customer.token,
    expected: [409],
    body: {
      themeKey: 'smart-light',
      version: customApp.data.application.version,
    },
  });
  const deactivated = await request(
    'PATCH',
    `/az/application-catalog/templates/${customTemplate.data.template.key}`,
    {
      token: rootToken,
      body: { isActive: false, version: 1 },
    },
  );
  const customerCatalog = await request(
    'GET',
    '/az/application-catalog?includeInactive=true',
    { token: customer.token },
  );
  assert(
    customerCatalog.data.templates.every(
      (item) => item.key !== customTemplate.data.template.key,
    ),
    'Non-root user exposed an inactive catalog item',
  );
  const rootCatalog = await request(
    'GET',
    '/az/application-catalog?includeInactive=true',
    { token: rootToken },
  );
  assert(
    rootCatalog.data.templates.some(
      (item) => item.key === customTemplate.data.template.key && !item.isActive,
    ),
    'Root cannot inspect inactive catalog items',
  );
  await request(
    'PATCH',
    `/az/application-catalog/templates/${customTemplate.data.template.key}`,
    {
      token: rootToken,
      body: { isActive: true, version: deactivated.data.template.version },
    },
  );

  const catalogOutbox = await prisma.outboxEvent.count({
    where: { aggregateId: { in: state.catalogIds } },
  });
  const catalogAudit = await prisma.auditLog.count({
    where: { resourceId: { in: state.catalogIds } },
  });
  assert(
    catalogOutbox >= 3 && catalogAudit >= 3,
    'Catalog audit/outbox is incomplete',
  );

  console.log(
    `\nApplication catalog API audit passed: ${checks.length}/${checks.length}`,
  );
}

try {
  await main();
} catch (error) {
  console.error(
    `\nApplication catalog API audit failed: ${error instanceof Error ? error.stack : error}`,
  );
  process.exitCode = 1;
} finally {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
}
