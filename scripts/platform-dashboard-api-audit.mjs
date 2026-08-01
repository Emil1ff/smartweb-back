import 'dotenv/config';

const baseUrl =
  process.env.PLATFORM_DASHBOARD_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api';
const rootIdentifier = process.env.LOCAL_ROOT_EMAIL ?? 'root@smartweb.local';
const rootPassword = process.env.LOCAL_ROOT_PASSWORD ?? 'SmartWebRoot123!';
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
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const payload = await response.json();
  const passed = expected.includes(response.status);
  checks.push({ method, path, status: response.status, passed });
  console.log(
    `${passed ? 'PASS' : 'FAIL'} ${method} ${response.status} ${path}`,
  );
  assert(passed, `Unexpected HTTP status for ${method} ${path}`, payload);
  return payload;
}

await request('GET', '/az/platform/dashboard', { expected: [401] });
const login = await request('POST', '/az/auth/login', {
  body: { identifier: rootIdentifier, password: rootPassword },
});
const dashboard = await request('GET', '/az/platform/dashboard', {
  token: login.data.tokens.accessToken,
});

assert(
  dashboard.domain === 'platform-dashboard',
  'Dashboard domain is invalid',
);
assert(
  dashboard.data.growth.length === 7,
  'Growth series must contain seven days',
);
assert(
  ['UP', 'DEGRADED'].includes(dashboard.data.health.outbox),
  'Outbox health is invalid',
  dashboard.data.health,
);
for (const key of [
  'users',
  'workspaces',
  'applications',
  'liveApplications',
  'activeSessions',
  'records',
]) {
  assert(
    Number.isInteger(dashboard.data.totals[key]) &&
      dashboard.data.totals[key] >= 0,
    `Dashboard total ${key} is invalid`,
  );
}

console.log(
  `Platform dashboard API audit passed: ${checks.length} HTTP checks.`,
);
