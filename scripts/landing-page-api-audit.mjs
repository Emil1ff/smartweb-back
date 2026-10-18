import 'dotenv/config';
import { createHash } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import {
  cleanupAuditBillingAccounts,
  grantAuditPlan,
} from './lib/platform-account-audit-fixture.mjs';

const baseUrl =
  process.env.LANDING_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api';
const runId = Date.now().toString().slice(-9);
const password = 'LandingAudit123!';
const maxHttpRequests = 93;
const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString:
      process.env.DATABASE_URL ??
      'postgresql://postgres:1234@127.0.0.1:5433/smart_back',
  }),
});
const state = {
  userIds: [],
  workspaceIds: [],
  applicationIds: [],
  aggregateIds: [],
};
const checks = [];

function assert(condition, message, details) {
  if (!condition)
    throw new Error(
      `${message}${details ? `: ${JSON.stringify(details)}` : ''}`,
    );
}

function assertCode(result, code) {
  assert(
    result.payload?.code === code,
    `Expected error code ${code}`,
    result.payload,
  );
}

function publicPath(path) {
  return path.replace(
    /\/preview\/[A-Za-z0-9_-]{43}(?=\/|$)/g,
    '/preview/[redacted]',
  );
}

async function request(method, path, { token, body, expected = [200] } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      'x-request-id': `landing-audit-${runId}`,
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
  checks.push({
    method,
    path: publicPath(path),
    status: response.status,
    passed,
  });
  console.log(
    `${passed ? 'PASS' : 'FAIL'} ${method.padEnd(6)} ${String(response.status).padEnd(3)} ${publicPath(path)}`,
  );
  assert(passed, `Unexpected HTTP status for ${method} ${path}`, payload);
  return { status: response.status, payload, headers: response.headers };
}

async function register(label) {
  const email = `landing.${label}.${runId}@example.test`;
  const result = await request('POST', '/az/auth/register', {
    expected: [201],
    body: {
      username: `landing${label}${runId}`,
      email,
      password,
      firstName: label,
      lastName: 'Landing Audit',
    },
  });
  const user = result.payload.data.user;
  const sessionId = result.payload.data.tokens.sessionId;
  state.userIds.push(user.id);
  state.aggregateIds.push(user.id, sessionId);
  return {
    id: user.id,
    email,
    token: result.payload.data.tokens.accessToken,
  };
}

async function addWorkspaceMember(owner, workspaceId, user, role) {
  const invited = await request(
    'POST',
    `/az/workspaces/${workspaceId}/invitations`,
    {
      token: owner.token,
      expected: [201],
      body: { email: user.email, role, expiresInHours: 72 },
    },
  );
  const invitation = invited.payload.data.invitation;
  state.aggregateIds.push(invitation.id);
  const accepted = await request('POST', '/az/workspace-invitations/accept', {
    token: user.token,
    body: { token: invitation.token },
  });
  state.aggregateIds.push(accepted.payload.data.membership.id);
  return accepted.payload.data.membership;
}

function responsiveGrid(y, height, width = 12) {
  return {
    desktop: { x: 0, y, width, height, hidden: false },
    tablet: { x: 0, y, width, height, hidden: false },
    mobile: { x: 0, y, width, height, hidden: false },
  };
}

function trackLanding(landing) {
  state.aggregateIds.push(landing.id);
  for (const page of landing.pages ?? []) {
    state.aggregateIds.push(page.id);
    for (const component of page.components ?? [])
      state.aggregateIds.push(component.id);
  }
}

function assertSafeLandingRuntime(payload) {
  const serialized = JSON.stringify(payload);
  for (const key of [
    'panelId',
    'models',
    'relations',
    'binding',
    'accessPolicy',
    'permissionCode',
    'memberships',
  ])
    assert(
      !serialized.includes(`"${key}"`),
      `Landing runtime leaked internal ${key} data`,
    );
}

async function cleanup() {
  try {
    const auditScope = [];
    if (state.userIds.length)
      auditScope.push({ userId: { in: [...new Set(state.userIds)] } });
    if (state.workspaceIds.length)
      auditScope.push({
        workspaceId: { in: [...new Set(state.workspaceIds)] },
      });
    if (state.applicationIds.length)
      auditScope.push({
        applicationId: { in: [...new Set(state.applicationIds)] },
      });
    if (auditScope.length)
      await prisma.auditLog.deleteMany({ where: { OR: auditScope } });

    const aggregateIds = [...new Set(state.aggregateIds)];
    if (aggregateIds.length)
      await prisma.outboxEvent.deleteMany({
        where: { aggregateId: { in: aggregateIds } },
      });

    if (state.userIds.length)
      await prisma.loginHistory.deleteMany({
        where: { userId: { in: [...new Set(state.userIds)] } },
      });

    if (state.workspaceIds.length)
      await prisma.workspace.deleteMany({
        where: { id: { in: [...new Set(state.workspaceIds)] } },
      });

    if (state.userIds.length) {
      await cleanupAuditBillingAccounts(prisma, state.userIds);
      await prisma.user.deleteMany({
        where: { id: { in: [...new Set(state.userIds)] } },
      });
    }
  } catch (error) {
    console.error('Cleanup failed:', error);
    throw error;
  }
}

async function main() {
  const owner = await register('owner');
  await grantAuditPlan(prisma, owner.id);
  const admin = await register('admin');
  const member = await register('member');
  const stranger = await register('stranger');

  const workspaceResult = await request('POST', '/az/workspaces', {
    token: owner.token,
    expected: [201],
    body: {
      name: `Landing Audit ${runId}`,
      slug: `landing-audit-${runId}`,
      type: 'COMPANY',
      panelMode: 'SINGLE',
    },
  });
  const workspace = workspaceResult.payload.data.workspace;
  state.workspaceIds.push(workspace.id);
  state.aggregateIds.push(workspace.id);
  assert(
    workspace.panelMode === 'SINGLE',
    'Landing audit workspace must use the canonical single-panel topology',
    workspace,
  );

  await addWorkspaceMember(owner, workspace.id, admin, 'ADMIN');
  await addWorkspaceMember(owner, workspace.id, member, 'MEMBER');

  const applicationResult = await request(
    'POST',
    `/az/workspaces/${workspace.id}/applications`,
    {
      token: owner.token,
      expected: [201],
      body: {
        name: `Hospital Studio ${runId}`,
        slug: `hospital-studio-${runId}`,
        visibility: 'PRIVATE',
        panelName: 'Hospital Admin',
      },
    },
  );
  const application = applicationResult.payload.data.application;
  const applicationId = application.id;
  const dashboardPanel = application.panels[0];
  state.applicationIds.push(applicationId);
  state.aggregateIds.push(applicationId, dashboardPanel.id);
  assert(
    application.isCanonical === true &&
      application.type === 'DASHBOARD' &&
      application.panelMode === 'SINGLE',
    'Landing must attach to the canonical workspace dashboard aggregate',
    application,
  );

  const emptyLanding = await request(
    'GET',
    `/az/applications/${applicationId}/landing`,
    { token: owner.token },
  );
  assert(
    emptyLanding.payload.data.landing === null,
    'A new application must not contain an implicit landing surface',
  );

  const strangerRead = await request(
    'GET',
    `/az/applications/${applicationId}/landing`,
    { token: stranger.token, expected: [404] },
  );
  assertCode(strangerRead, 'APPLICATION_NOT_FOUND');

  const landingDefinition = {
    title: `Hospital ${runId}`,
    description: 'Patient-first care, appointments and clinical services.',
    templateKey: 'saas',
    visibility: 'PUBLIC',
    enabled: false,
    structureMode: 'MULTI_PAGE',
    seo: {
      title: `Hospital ${runId}`,
      description: 'Book appointments and discover our clinical services.',
      keywords: ['hospital', 'appointment', 'doctor'],
      noIndex: false,
      canonicalPath: '/',
      ogTitle: `Hospital ${runId}`,
      ogDescription: 'Trusted care for every stage of life.',
    },
    settings: {
      showPoweredBy: true,
      cookieBanner: true,
      navigationBehavior: 'FIXED',
    },
  };

  const memberCreate = await request(
    'POST',
    `/az/applications/${applicationId}/landing`,
    {
      token: member.token,
      expected: [403],
      body: landingDefinition,
    },
  );
  assertCode(memberCreate, 'APPLICATION_ROLE_REQUIRED');

  const strangerCreate = await request(
    'POST',
    `/az/applications/${applicationId}/landing`,
    {
      token: stranger.token,
      expected: [404],
      body: landingDefinition,
    },
  );
  assertCode(strangerCreate, 'APPLICATION_NOT_FOUND');

  const templates = await request(
    'GET',
    `/az/applications/${applicationId}/landing/templates`,
    { token: member.token },
  );
  const templateKeys = new Set(
    templates.payload.data.templates.map(({ key }) => key),
  );
  assert(
    ['blank', 'saas', 'texnoland'].every((key) => templateKeys.has(key)),
    'Landing template registry is incomplete',
    templates.payload.data.templates,
  );

  const concurrentCreates = await Promise.all([
    request('POST', `/az/applications/${applicationId}/landing`, {
      token: owner.token,
      expected: [201, 409],
      body: landingDefinition,
    }),
    request('POST', `/az/applications/${applicationId}/landing`, {
      token: admin.token,
      expected: [201, 409],
      body: landingDefinition,
    }),
  ]);
  assert(
    concurrentCreates.filter(({ status }) => status === 201).length === 1 &&
      concurrentCreates.filter(({ status }) => status === 409).length === 1,
    'Concurrent landing bootstrap must produce exactly one winner',
    concurrentCreates.map(({ status, payload }) => ({
      status,
      code: payload?.code,
    })),
  );
  const duplicateCreate = concurrentCreates.find(
    ({ status }) => status === 409,
  );
  assertCode(duplicateCreate, 'LANDING_ALREADY_EXISTS');
  const createdLanding = concurrentCreates.find(({ status }) => status === 201)
    .payload.data.landing;
  trackLanding(createdLanding);
  assert(
    createdLanding.pages.length === 1 &&
      createdLanding.pages[0].isHome === true &&
      createdLanding.pages[0].components.length === 8,
    'SaaS landing template was not materialized atomically',
    createdLanding,
  );
  let landing = createdLanding;
  let homePage = createdLanding.pages[0];

  const storedLanding = await prisma.landingSite.findUnique({
    where: { applicationId },
    include: { panel: { include: { audienceRoles: true } } },
  });
  assert(storedLanding, 'Landing persistence row was not created');
  assert(
    storedLanding.panel.surfaceType === 'LANDING' &&
      storedLanding.panel.isSystem === true &&
      storedLanding.panel.isDefault === false &&
      storedLanding.panel.isActive === true &&
      storedLanding.panel.accessPolicy === null &&
      storedLanding.panel.audienceRoles.length === 0,
    'Internal landing panel invariants are invalid',
    storedLanding.panel,
  );

  const dashboardPanels = await request(
    'GET',
    `/az/applications/${applicationId}/panels`,
    { token: owner.token },
  );
  assert(
    dashboardPanels.payload.data.panels.length === 1 &&
      dashboardPanels.payload.data.panels.every(
        ({ surfaceType }) => surfaceType === 'DASHBOARD',
      ),
    'Normal panel catalog exposed the internal landing panel',
    dashboardPanels.payload.data.panels,
  );

  const dashboardPages = await request(
    'GET',
    `/az/applications/${applicationId}/pages`,
    { token: owner.token },
  );
  assert(
    dashboardPages.payload.data.pages.length > 0 &&
      dashboardPages.payload.data.pages.every(
        ({ panelId }) => panelId === dashboardPanel.id,
      ),
    'Normal page catalog exposed an internal landing page',
    dashboardPages.payload.data.pages,
  );
  const dashboardHome = dashboardPages.payload.data.pages.find(
    ({ isHome }) => isHome,
  );
  assert(dashboardHome, 'Dashboard home page was not bootstrapped');
  state.aggregateIds.push(
    ...dashboardPages.payload.data.pages.map(({ id }) => id),
  );

  const updatedLanding = await request(
    'PATCH',
    `/az/applications/${applicationId}/landing`,
    {
      token: admin.token,
      body: {
        title: `Hospital Platform ${runId}`,
        version: landing.version,
      },
    },
  );
  landing = updatedLanding.payload.data.landing;
  assert(
    landing.version === createdLanding.version + 1,
    'Landing optimistic version did not advance',
    landing,
  );

  const staleLanding = await request(
    'PATCH',
    `/az/applications/${applicationId}/landing`,
    {
      token: owner.token,
      expected: [409],
      body: {
        description: 'Stale update must not win.',
        version: createdLanding.version,
      },
    },
  );
  assertCode(staleLanding, 'LANDING_VERSION_CONFLICT');

  const memberUpdate = await request(
    'PATCH',
    `/az/applications/${applicationId}/landing`,
    {
      token: member.token,
      expected: [403],
      body: { title: 'Unauthorized', version: landing.version },
    },
  );
  assertCode(memberUpdate, 'APPLICATION_ROLE_REQUIRED');

  const strangerUpdate = await request(
    'PATCH',
    `/az/applications/${applicationId}/landing`,
    {
      token: stranger.token,
      expected: [404],
      body: { title: 'Hidden application', version: landing.version },
    },
  );
  assertCode(strangerUpdate, 'APPLICATION_NOT_FOUND');

  const aboutCreated = await request(
    'POST',
    `/az/applications/${applicationId}/landing/pages`,
    {
      token: admin.token,
      expected: [201],
      body: {
        name: 'About our hospital',
        slug: 'about',
        icon: 'hospital',
        presentation: {
          title: 'About our hospital',
          description: 'Clinical teams working around each patient.',
          noIndex: false,
        },
      },
    },
  );
  let aboutPage = aboutCreated.payload.data.page;
  state.aggregateIds.push(aboutPage.id);

  const aboutAsHome = await request(
    'PATCH',
    `/az/applications/${applicationId}/landing/pages/${aboutPage.id}`,
    {
      token: owner.token,
      body: { isHome: true, version: aboutPage.version },
    },
  );
  aboutPage = aboutAsHome.payload.data.page;
  assert(aboutPage.isHome === true, 'New landing home was not selected');

  const demoteOnlyHome = await request(
    'PATCH',
    `/az/applications/${applicationId}/landing/pages/${aboutPage.id}`,
    {
      token: owner.token,
      expected: [400],
      body: { isHome: false, version: aboutPage.version },
    },
  );
  assertCode(demoteOnlyHome, 'LANDING_HOME_REQUIRED');

  const pagesAfterFirstSwitch = await request(
    'GET',
    `/az/applications/${applicationId}/landing/pages`,
    { token: owner.token },
  );
  homePage = pagesAfterFirstSwitch.payload.data.pages.find(
    ({ id }) => id === homePage.id,
  );
  aboutPage = pagesAfterFirstSwitch.payload.data.pages.find(
    ({ id }) => id === aboutPage.id,
  );

  const originalAsHome = await request(
    'PATCH',
    `/az/applications/${applicationId}/landing/pages/${homePage.id}`,
    {
      token: admin.token,
      body: { isHome: true, version: homePage.version },
    },
  );
  homePage = originalAsHome.payload.data.page;

  const pagesAfterSecondSwitch = await request(
    'GET',
    `/az/applications/${applicationId}/landing/pages`,
    { token: member.token },
  );
  const currentPages = pagesAfterSecondSwitch.payload.data.pages;
  assert(
    currentPages.filter(({ isHome }) => isHome).length === 1 &&
      currentPages.find(({ isHome }) => isHome).id === homePage.id,
    'Landing must retain exactly one home page after switches',
    currentPages,
  );
  aboutPage = currentPages.find(({ id }) => id === aboutPage.id);

  const visibleAboutVersion = aboutPage.version;
  const hiddenAbout = await request(
    'PATCH',
    `/az/applications/${applicationId}/landing/pages/${aboutPage.id}`,
    {
      token: owner.token,
      body: { status: 'HIDDEN', version: aboutPage.version },
    },
  );
  aboutPage = hiddenAbout.payload.data.page;
  assert(
    aboutPage.status === 'HIDDEN',
    'Landing page was not hidden',
    aboutPage,
  );

  const staleAbout = await request(
    'PATCH',
    `/az/applications/${applicationId}/landing/pages/${aboutPage.id}`,
    {
      token: owner.token,
      expected: [409],
      body: {
        name: 'Stale hidden page update',
        version: visibleAboutVersion,
      },
    },
  );
  assertCode(staleAbout, 'LANDING_PAGE_VERSION_CONFLICT');

  const deleteHome = await request(
    'DELETE',
    `/az/applications/${applicationId}/landing/pages/${homePage.id}?version=${homePage.version}`,
    { token: owner.token, expected: [400] },
  );
  assertCode(deleteHome, 'LANDING_HOME_PROTECTED');

  const disposableCreated = await request(
    'POST',
    `/az/applications/${applicationId}/landing/pages`,
    {
      token: owner.token,
      expected: [201],
      body: { name: 'Disposable page', slug: 'disposable' },
    },
  );
  let disposablePage = disposableCreated.payload.data.page;
  state.aggregateIds.push(disposablePage.id);

  const disposableUpdated = await request(
    'PATCH',
    `/az/applications/${applicationId}/landing/pages/${disposablePage.id}`,
    {
      token: owner.token,
      body: {
        name: 'Disposable page updated',
        version: disposablePage.version,
      },
    },
  );
  const disposableStaleVersion = disposablePage.version;
  disposablePage = disposableUpdated.payload.data.page;

  const staleDisposableDelete = await request(
    'DELETE',
    `/az/applications/${applicationId}/landing/pages/${disposablePage.id}?version=${disposableStaleVersion}`,
    { token: owner.token, expected: [409] },
  );
  assertCode(staleDisposableDelete, 'LANDING_PAGE_VERSION_CONFLICT');

  await request(
    'DELETE',
    `/az/applications/${applicationId}/landing/pages/${disposablePage.id}?version=${disposablePage.version}`,
    { token: admin.token },
  );

  const textCreated = await request(
    'POST',
    `/az/applications/${applicationId}/pages/${homePage.id}/components`,
    {
      token: owner.token,
      expected: [201],
      body: {
        key: 'clinical_intro',
        type: 'TEXT',
        componentVersion: 1,
        grid: responsiveGrid(29, 1),
        config: {
          eyebrow: 'Clinical excellence',
          title: 'Care built around patients',
          body: 'Meet experienced teams across every major specialty.',
          alignment: 'LEFT',
        },
        binding: {},
      },
    },
  );
  let textComponent = textCreated.payload.data.component;
  state.aggregateIds.push(textComponent.id);

  const ctaCreated = await request(
    'POST',
    `/az/applications/${applicationId}/pages/${homePage.id}/components`,
    {
      token: admin.token,
      expected: [201],
      body: {
        key: 'about_cta',
        type: 'CTA',
        componentVersion: 1,
        grid: responsiveGrid(30, 2),
        config: {
          title: 'Meet our clinical team',
          description: 'Learn how our specialists coordinate patient care.',
          alignment: 'CENTER',
          primaryAction: {
            type: 'NAVIGATE',
            label: 'About us',
            targetPageId: aboutPage.id,
          },
        },
        binding: {},
      },
    },
  );
  const ctaComponent = ctaCreated.payload.data.component;
  state.aggregateIds.push(ctaComponent.id);

  const dataComponentOnLanding = await request(
    'POST',
    `/az/applications/${applicationId}/pages/${homePage.id}/components`,
    {
      token: owner.token,
      expected: [400],
      body: {
        key: 'invalid_table',
        type: 'TABLE',
        componentVersion: 1,
        grid: responsiveGrid(40, 3, 4),
        config: { title: 'Internal records' },
        binding: {},
      },
    },
  );
  assertCode(dataComponentOnLanding, 'LANDING_COMPONENT_TYPE_REQUIRED');

  const presentationOnDashboard = await request(
    'POST',
    `/az/applications/${applicationId}/pages/${dashboardHome.id}/components`,
    {
      token: owner.token,
      expected: [400],
      body: {
        key: 'invalid_dashboard_hero',
        type: 'HERO',
        componentVersion: 1,
        grid: responsiveGrid(80, 4, 6),
        config: { title: 'Wrong surface' },
        binding: {},
      },
    },
  );
  assertCode(presentationOnDashboard, 'DASHBOARD_COMPONENT_TYPE_REQUIRED');

  const landingAccessPolicy = await request(
    'POST',
    `/az/applications/${applicationId}/pages/${homePage.id}/components`,
    {
      token: owner.token,
      expected: [400],
      body: {
        key: 'invalid_policy',
        type: 'TEXT',
        componentVersion: 1,
        grid: responsiveGrid(40, 1),
        config: { title: 'Wrong policy boundary' },
        binding: {},
        accessPolicy: { permissionCode: 'hospital.View' },
      },
    },
  );
  assertCode(landingAccessPolicy, 'LANDING_ACCESS_POLICY_NOT_ALLOWED');

  const previewResult = await request(
    'POST',
    `/az/applications/${applicationId}/preview-tokens`,
    {
      token: owner.token,
      expected: [201],
      body: { ttlSeconds: 300 },
    },
  );
  const preview = previewResult.payload.data.previewToken;
  state.aggregateIds.push(preview.id);
  assert(
    /^[A-Za-z0-9_-]{43}$/.test(preview.token),
    'Raw preview token has invalid entropy or format',
  );
  const storedPreview = await prisma.previewToken.findUnique({
    where: { id: preview.id },
  });
  assert(storedPreview, 'Preview token was not persisted');
  assert(
    storedPreview.tokenHash !== preview.token &&
      storedPreview.tokenHash ===
        createHash('sha256').update(preview.token).digest('hex'),
    'Preview token was not stored as a SHA-256 hash',
  );

  const previewList = await request(
    'GET',
    `/az/applications/${applicationId}/preview-tokens`,
    { token: owner.token },
  );
  assert(
    previewList.payload.data.tokens.every(
      (item) => !('token' in item) && !('tokenHash' in item),
    ),
    'Preview token list leaked token material',
  );

  const previewBootstrap = await request(
    'GET',
    `/az/preview/${preview.token}/landing/bootstrap`,
  );
  assertSafeLandingRuntime(previewBootstrap.payload.data);
  assert(
    previewBootstrap.payload.data.pages.some(
      ({ slug }) => slug === aboutPage.slug,
    ),
    'Draft preview navigation must expose the hidden page to its editor',
    previewBootstrap.payload.data.pages,
  );
  assert(
    previewBootstrap.headers.get('cache-control')?.includes('no-store') &&
      previewBootstrap.headers.get('x-robots-tag')?.includes('noindex'),
    'Landing preview security headers are missing',
  );

  const previewHome = await request(
    'GET',
    `/az/preview/${preview.token}/landing/pages/${homePage.slug}`,
  );
  assertSafeLandingRuntime(previewHome.payload.data);
  const previewCta = previewHome.payload.data.page.components.find(
    ({ key }) => key === ctaComponent.key,
  );
  assert(
    previewCta?.config?.primaryAction?.targetPageSlug === aboutPage.slug &&
      !('targetPageId' in previewCta.config.primaryAction),
    'Landing action was not converted to a safe route slug',
    previewCta,
  );

  await request(
    'GET',
    `/az/preview/${preview.token}/landing/pages/${aboutPage.slug}`,
  );

  const dashboardPreview = await request(
    'GET',
    `/az/preview/${preview.token}/bootstrap`,
  );
  assert(
    dashboardPreview.payload.data.panels.every(
      ({ surfaceType }) => surfaceType !== 'LANDING',
    ),
    'Dashboard preview exposed the internal landing panel',
    dashboardPreview.payload.data.panels,
  );

  const updatedText = await request(
    'PATCH',
    `/az/applications/${applicationId}/pages/${homePage.id}/components/${textComponent.id}`,
    {
      token: admin.token,
      body: {
        config: {
          eyebrow: 'Clinical excellence',
          title: 'Care built around every patient',
          body: 'Meet experienced teams across every major specialty.',
          alignment: 'LEFT',
        },
        version: textComponent.version,
      },
    },
  );
  textComponent = updatedText.payload.data.component;
  assert(
    textComponent.version > textCreated.payload.data.component.version,
    'Component optimistic version did not advance',
  );

  const stalePreview = await request(
    'GET',
    `/az/preview/${preview.token}/landing/bootstrap`,
    { expected: [409] },
  );
  assertCode(stalePreview, 'PREVIEW_REVISION_STALE');

  const stalePublish = await request(
    'POST',
    `/az/applications/${applicationId}/publish`,
    {
      token: owner.token,
      expected: [409],
      body: { expectedRevision: preview.draftRevision },
    },
  );
  assertCode(stalePublish, 'DRAFT_REVISION_CONFLICT');

  const revokedPreviewResult = await request(
    'POST',
    `/az/applications/${applicationId}/preview-tokens`,
    {
      token: owner.token,
      expected: [201],
      body: { ttlSeconds: 300 },
    },
  );
  const revokedPreview = revokedPreviewResult.payload.data.previewToken;
  state.aggregateIds.push(revokedPreview.id);

  await request(
    'DELETE',
    `/az/applications/${applicationId}/preview-tokens/${revokedPreview.id}`,
    { token: owner.token },
  );
  const revokedRuntime = await request(
    'GET',
    `/az/preview/${revokedPreview.token}/landing/bootstrap`,
    { expected: [410] },
  );
  assertCode(revokedRuntime, 'PREVIEW_TOKEN_REVOKED');

  const disabledValidation = await request(
    'POST',
    `/az/applications/${applicationId}/publish/validate`,
    { token: owner.token, expected: [201] },
  );
  assert(
    disabledValidation.payload.data.valid === true,
    'Disabled landing draft should still be publishable',
    disabledValidation.payload.data,
  );

  const disabledDraft = await request(
    'GET',
    `/az/applications/${applicationId}/draft`,
    { token: owner.token },
  );
  const disabledRevision = disabledDraft.payload.data.draft.revision;
  await request('POST', `/az/applications/${applicationId}/publish`, {
    token: owner.token,
    expected: [201],
    body: { expectedRevision: disabledRevision },
  });

  const disabledRuntime = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/landing/bootstrap`,
    { expected: [404] },
  );
  assertCode(disabledRuntime, 'LANDING_NOT_ENABLED');

  const enabledLanding = await request(
    'PATCH',
    `/az/applications/${applicationId}/landing`,
    {
      token: owner.token,
      body: { enabled: true, version: landing.version },
    },
  );
  landing = enabledLanding.payload.data.landing;

  const immutableDisabledRuntime = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/landing/bootstrap`,
    { expected: [404] },
  );
  assertCode(immutableDisabledRuntime, 'LANDING_NOT_ENABLED');

  const publicDraft = await request(
    'GET',
    `/az/applications/${applicationId}/draft`,
    { token: owner.token },
  );
  const publicRevision = publicDraft.payload.data.draft.revision;
  await request('POST', `/az/applications/${applicationId}/publish`, {
    token: admin.token,
    expected: [201],
    body: { expectedRevision: publicRevision },
  });

  const publicBootstrap = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/landing/bootstrap`,
  );
  assertSafeLandingRuntime(publicBootstrap.payload.data);
  assert(
    publicBootstrap.payload.data.landing.visibility === 'PUBLIC' &&
      publicBootstrap.payload.data.pages.every(
        ({ slug }) => slug !== aboutPage.slug,
      ),
    'Published navigation must hide HIDDEN pages',
    publicBootstrap.payload.data,
  );

  const publicHome = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/landing/pages/${homePage.slug}`,
  );
  assertSafeLandingRuntime(publicHome.payload.data);
  const publicContact = publicHome.payload.data.page.components.find(
    ({ type }) => type === 'CONTACT_FORM',
  );
  assert(publicContact, 'Published contact component is missing');
  const trackedPageView = await request(
    'POST',
    `/az/applications/${applicationId}/runtime/landing/pages/${homePage.slug}/events`,
    { expected: [202], body: { eventType: 'PAGE_VIEW' } },
  );
  assert(
    trackedPageView.payload.data.accepted === true,
    'Published landing page view was not accepted',
  );
  const invalidCtaEvent = await request(
    'POST',
    `/az/applications/${applicationId}/runtime/landing/pages/${homePage.slug}/events`,
    {
      expected: [400],
      body: {
        eventType: 'CTA_CLICK',
        componentKey: ctaComponent.key,
        actionType: 'AUTH_REGISTER',
      },
    },
  );
  assertCode(invalidCtaEvent, 'LANDING_EVENT_INVALID');
  await request(
    'POST',
    `/az/applications/${applicationId}/runtime/landing/pages/${homePage.slug}/events`,
    {
      expected: [202],
      body: {
        eventType: 'CTA_CLICK',
        componentKey: ctaComponent.key,
        actionType: 'NAVIGATE',
      },
    },
  );
  const invalidSubmission = await request(
    'POST',
    `/az/applications/${applicationId}/runtime/landing/pages/${homePage.slug}/submissions`,
    {
      expected: [400],
      body: {
        componentKey: publicContact.key,
        values: { name: 'Visitor', email: 'invalid', message: 'Hello' },
      },
    },
  );
  assertCode(invalidSubmission, 'LANDING_SUBMISSION_INVALID');
  const acceptedSubmission = await request(
    'POST',
    `/az/applications/${applicationId}/runtime/landing/pages/${homePage.slug}/submissions`,
    {
      expected: [201],
      body: {
        componentKey: publicContact.key,
        values: {
          name: 'Hospital Visitor',
          email: 'visitor@example.com',
          message: 'I would like to book an appointment.',
        },
      },
    },
  );
  const submission = acceptedSubmission.payload.data.submission;
  state.aggregateIds.push(submission.id);
  const inbox = await request(
    'GET',
    `/az/applications/${applicationId}/landing/submissions`,
    { token: owner.token },
  );
  assert(
    inbox.payload.data.submissions.some(({ id }) => id === submission.id) &&
      inbox.payload.data.unread >= 1,
    'Accepted landing submission did not reach the Studio inbox',
    inbox.payload.data,
  );
  const analytics = await request(
    'GET',
    `/az/applications/${applicationId}/landing/analytics`,
    { token: owner.token },
  );
  assert(
    analytics.payload.data.totals.pageViews >= 1 &&
      analytics.payload.data.totals.ctaClicks >= 1 &&
      analytics.payload.data.totals.formSubmissions >= 1 &&
      analytics.payload.data.topActions.some(
        ({ componentKey, actionType, clicks }) =>
          componentKey === ctaComponent.key &&
          actionType === 'NAVIGATE' &&
          clicks >= 1,
      ),
    'Landing analytics did not aggregate published activity',
    analytics.payload.data,
  );
  const readSubmission = await request(
    'PATCH',
    `/az/applications/${applicationId}/landing/submissions/${submission.id}`,
    {
      token: admin.token,
      body: { status: 'READ', version: submission.version },
    },
  );
  assert(
    readSubmission.payload.data.submission.status === 'READ',
    'Landing submission status did not change',
    readSubmission.payload.data,
  );
  const publicCta = publicHome.payload.data.page.components.find(
    ({ key }) => key === ctaComponent.key,
  );
  assert(
    publicCta?.config?.primaryAction?.targetPageSlug === aboutPage.slug,
    'Published action cannot route to the hidden target page',
    publicCta,
  );

  const publicHiddenPage = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/landing/pages/${aboutPage.slug}`,
  );
  assertSafeLandingRuntime(publicHiddenPage.payload.data);
  assert(
    publicHiddenPage.payload.data.page.slug === aboutPage.slug,
    'HIDDEN landing page must remain directly routable',
  );

  const dashboardRuntime = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/bootstrap`,
    { token: owner.token },
  );
  assert(
    dashboardRuntime.payload.data.panels.every(
      ({ surfaceType }) => surfaceType !== 'LANDING',
    ),
    'Dashboard runtime exposed the internal landing panel',
    dashboardRuntime.payload.data.panels,
  );

  const privateLanding = await request(
    'PATCH',
    `/az/applications/${applicationId}/landing`,
    {
      token: admin.token,
      body: { visibility: 'PRIVATE', version: landing.version },
    },
  );
  landing = privateLanding.payload.data.landing;

  const immutablePublicRuntime = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/landing/bootstrap`,
  );
  assert(
    immutablePublicRuntime.payload.data.landing.visibility === 'PUBLIC',
    'Unpublished PRIVATE draft mutated the current PUBLIC snapshot',
    immutablePublicRuntime.payload.data.landing,
  );

  const privateDraft = await request(
    'GET',
    `/az/applications/${applicationId}/draft`,
    { token: owner.token },
  );
  const privateRevision = privateDraft.payload.data.draft.revision;
  await request('POST', `/az/applications/${applicationId}/publish`, {
    token: owner.token,
    expected: [201],
    body: { expectedRevision: privateRevision },
  });

  const anonymousPrivate = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/landing/bootstrap`,
    { expected: [404] },
  );
  assertCode(anonymousPrivate, 'LANDING_ACCESS_REQUIRED');

  const workspaceAdminPrivate = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/landing/bootstrap`,
    { token: admin.token, expected: [404] },
  );
  assertCode(workspaceAdminPrivate, 'LANDING_ACCESS_REQUIRED');

  const workspaceMemberPrivate = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/landing/bootstrap`,
    { token: member.token, expected: [404] },
  );
  assertCode(workspaceMemberPrivate, 'LANDING_ACCESS_REQUIRED');

  const ownerPrivate = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/landing/bootstrap`,
    { token: owner.token },
  );
  assert(
    ownerPrivate.payload.data.landing.visibility === 'PRIVATE',
    'Application owner cannot access the PRIVATE landing runtime',
  );

  const applicationInvitationResult = await request(
    'POST',
    `/az/applications/${applicationId}/invitations`,
    {
      token: owner.token,
      expected: [201],
      body: { email: member.email, expiresInHours: 72 },
    },
  );
  const applicationInvitation =
    applicationInvitationResult.payload.data.invitation;
  state.aggregateIds.push(applicationInvitation.id);

  const acceptedApplicationInvitation = await request(
    'POST',
    '/az/application-invitations/accept',
    {
      token: member.token,
      body: { token: applicationInvitation.token },
    },
  );
  let applicationMembership =
    acceptedApplicationInvitation.payload.data.membership;
  state.aggregateIds.push(applicationMembership.id);

  await request(
    'GET',
    `/az/applications/${applicationId}/runtime/landing/bootstrap`,
    { token: member.token },
  );

  const membersResult = await request(
    'GET',
    `/az/applications/${applicationId}/members`,
    { token: owner.token },
  );
  applicationMembership = membersResult.payload.data.memberships.find(
    ({ userId }) => userId === member.id,
  );
  assert(
    applicationMembership?.status === 'ACTIVE',
    'Accepted application membership was not listed as active',
    membersResult.payload.data.memberships,
  );

  const suspendedMembership = await request(
    'PATCH',
    `/az/applications/${applicationId}/members/${applicationMembership.id}`,
    {
      token: owner.token,
      body: {
        status: 'SUSPENDED',
        version: applicationMembership.version,
      },
    },
  );
  applicationMembership = suspendedMembership.payload.data.membership;

  const suspendedMemberRuntime = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/landing/bootstrap`,
    { token: member.token, expected: [404] },
  );
  assertCode(suspendedMemberRuntime, 'LANDING_ACCESS_REQUIRED');

  const activeMembership = await request(
    'PATCH',
    `/az/applications/${applicationId}/members/${applicationMembership.id}`,
    {
      token: owner.token,
      body: {
        status: 'ACTIVE',
        version: applicationMembership.version,
      },
    },
  );
  applicationMembership = activeMembership.payload.data.membership;

  await request(
    'GET',
    `/az/applications/${applicationId}/runtime/landing/bootstrap`,
    { token: member.token },
  );

  const finalPreviewResult = await request(
    'POST',
    `/az/applications/${applicationId}/preview-tokens`,
    {
      token: owner.token,
      expected: [201],
      body: { ttlSeconds: 300 },
    },
  );
  const finalPreview = finalPreviewResult.payload.data.previewToken;
  state.aggregateIds.push(finalPreview.id);

  await request('DELETE', `/az/applications/${applicationId}`, {
    token: owner.token,
  });

  const deletedRuntime = await request(
    'GET',
    `/az/applications/${applicationId}/runtime/landing/bootstrap`,
    { expected: [404] },
  );
  assertCode(deletedRuntime, 'LANDING_RUNTIME_NOT_FOUND');

  const deletedPreview = await request(
    'GET',
    `/az/preview/${finalPreview.token}/landing/bootstrap`,
    { expected: [404] },
  );
  assertCode(deletedPreview, 'PREVIEW_TOKEN_NOT_FOUND');

  const previewRows = await prisma.previewToken.findMany({
    where: { applicationId },
    select: { revokedAt: true },
  });
  assert(
    previewRows.length >= 3 &&
      previewRows.every(({ revokedAt }) => revokedAt !== null),
    'Application deletion did not revoke every active preview token',
    previewRows,
  );

  const domains = await prisma.domainMapping.findMany({
    where: { applicationId },
    select: { status: true, deletedAt: true },
  });
  assert(
    domains.length > 0 && domains.every(({ status }) => status === 'SUSPENDED'),
    'Application deletion did not suspend its domain mappings',
    domains,
  );

  const deletionAudit = await prisma.auditLog.findFirst({
    where: {
      applicationId,
      action: 'APPLICATION_DELETED',
      resourceId: applicationId,
    },
    orderBy: { createdAt: 'desc' },
  });
  assert(
    Number(deletionAudit?.newValue?.revokedPreviewTokenCount) >= 1,
    'Application deletion audit omitted the revoked preview-token count',
    deletionAudit,
  );

  const publishedHiddenPage = await prisma.publishedVersion.findFirst({
    where: { applicationId },
    orderBy: { version: 'desc' },
    select: { snapshot: true },
  });
  const snapshotPages = publishedHiddenPage?.snapshot?.pages;
  assert(
    Array.isArray(snapshotPages) &&
      snapshotPages.some(
        ({ id, status }) => id === aboutPage.id && status === 'HIDDEN',
      ) &&
      snapshotPages.some(
        ({ id, status }) => id === homePage.id && status === 'ACTIVE',
      ),
    'Published landing snapshot did not preserve HIDDEN while activating DRAFT pages',
    snapshotPages,
  );

  assert(
    checks.length <= maxHttpRequests,
    `Landing audit exceeded its ${maxHttpRequests}-request budget`,
    { requests: checks.length },
  );
  assert(
    checks.every(({ passed }) => passed),
    'One or more landing API checks failed',
    checks.filter(({ passed }) => !passed),
  );
  console.log(
    `\nLanding page API audit passed: ${checks.length} HTTP checks (budget ${maxHttpRequests}).`,
  );
}

let failure;
try {
  await main();
} catch (error) {
  failure = error;
  console.error('\nLanding page API audit failed:', error);
  process.exitCode = 1;
} finally {
  try {
    await cleanup();
  } catch (error) {
    if (!failure) process.exitCode = 1;
  }
  await prisma.$disconnect();
}
