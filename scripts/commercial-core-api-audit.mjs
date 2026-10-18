import 'dotenv/config';
import { randomUUID } from 'node:crypto';

const baseUrl =
  process.env.COMMERCIAL_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api';
const rootIdentifier = process.env.LOCAL_ROOT_EMAIL ?? 'root@smartweb.local';
const rootPassword = process.env.LOCAL_ROOT_PASSWORD ?? 'SmartWebRoot123!';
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
  { token, body, expected = [200, 201] } = {},
) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      'x-request-id': randomUUID(),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const payload = await response.json();
  const passed = expected.includes(response.status);
  checks.push({ method, path, status: response.status, passed });
  console.log(
    `${passed ? 'PASS' : 'FAIL'} ${method} ${response.status} ${path}`,
  );
  assert(passed, `Unexpected status for ${method} ${path}`, payload);
  return payload;
}

const publicPlans = await request('GET', '/az/billing/plans');
assert(
  publicPlans.data.plans.some((plan) => plan.code === 'FREE'),
  'FREE plan missing',
);
assert(
  publicPlans.data.plans.some((plan) => plan.code === 'PRO'),
  'PRO plan missing',
);
const checkoutProviders = await request('GET', '/az/billing/providers');
assert(
  checkoutProviders.data.providers.some(
    (provider) => provider.key === 'MANUAL',
  ),
  'Active MANUAL checkout provider missing',
);
assert(
  checkoutProviders.data.providers.every(
    (provider) =>
      !('credentialMask' in provider) && !('credentialsCiphertext' in provider),
  ),
  'Checkout provider endpoint leaked credential metadata',
);
await request('GET', '/az/platform/billing/providers', { expected: [401] });

const login = await request('POST', '/az/auth/login', {
  body: { identifier: rootIdentifier, password: rootPassword },
});
const token = login.data.tokens.accessToken;
const providers = await request('GET', '/az/platform/billing/providers', {
  token,
});
const manual = providers.data.providers.find(
  (provider) => provider.key === 'MANUAL',
);
assert(manual?.status === 'ACTIVE', 'MANUAL provider must be active', manual);
assert(!('credentialsCiphertext' in manual), 'Encrypted provider data leaked');

const suffix = Date.now().toString(36);
const workspaceResponse = await request('POST', '/az/workspaces', {
  token,
  body: {
    name: `Commercial Audit ${suffix}`,
    slug: `commercial-${suffix}`,
    type: 'COMPANY',
    panelMode: 'SINGLE',
  },
});
const workspace = workspaceResponse.data.workspace;
const legacyCheckout = await request(
  'POST',
  `/az/workspaces/${workspace.id}/billing/checkout`,
  {
    token,
    expected: [410],
    body: {
      planCode: 'PRO',
      providerKey: 'MANUAL',
      idempotencyKey: randomUUID(),
    },
  },
);
assert(
  legacyCheckout.code === 'LEGACY_WORKSPACE_CHECKOUT_DEPRECATED' &&
    legacyCheckout.checks?.replacement?.uiPath === '/studio/plans',
  'Legacy workspace checkout did not fail closed with account-billing replacement',
  legacyCheckout,
);
await request('POST', '/az/billing/me/checkout', {
  token,
  body: {
    planCode: 'PRO',
    providerKey: 'MANUAL',
    idempotencyKey: randomUUID(),
  },
});
const overview = await request('GET', '/az/billing/me', { token });
assert(
  overview.data.effectivePlan.code === 'PRO',
  'PRO entitlement did not activate',
);
assert(
  overview.data.entitlements.custom_domain.enabled === true,
  'Custom-domain entitlement missing',
);

const applicationResponse = await request(
  'POST',
  `/az/workspaces/${workspace.id}/applications`,
  {
    token,
    body: {
      name: `Audit App ${suffix}`,
      slug: `audit-app-${suffix}`,
      panelName: 'Admin panel',
    },
  },
);
const application = applicationResponse.data.application;
const domainResponse = await request(
  'POST',
  `/az/applications/${application.id}/domains`,
  {
    token,
    body: { hostname: `${suffix}.commercial-audit.example` },
  },
);
assert(
  domainResponse.data.verification.ownership.type === 'TXT',
  'TXT challenge missing',
);
assert(
  domainResponse.data.verification.routing.type === 'CNAME',
  'CNAME routing instruction missing',
);
const domain = domainResponse.data.domain;
await request(
  'POST',
  `/az/applications/${application.id}/domains/${domain.id}/verify`,
  {
    token,
    body: { version: domain.version },
    expected: [409],
  },
);
const domains = await request(
  'GET',
  `/az/applications/${application.id}/domains`,
  { token },
);
const failedDomain = domains.data.domains.find((item) => item.id === domain.id);
assert(
  failedDomain.status === 'VERIFICATION_FAILED',
  'Failed DNS status was not persisted',
);
await request(
  'DELETE',
  `/az/applications/${application.id}/domains/${domain.id}`,
  { token },
);

console.log(`Commercial core API audit passed: ${checks.length} HTTP checks.`);
