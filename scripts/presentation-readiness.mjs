const apiBaseUrl = (
  process.env.PRESENTATION_API_URL ?? 'http://127.0.0.1:3000'
).replace(/\/$/, '');
const webBaseUrl = (
  process.env.PRESENTATION_WEB_URL ?? 'http://localhost:3001'
).replace(/\/$/, '');

const results = [];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function check(name, action) {
  try {
    const detail = await action();
    results.push({ name, ok: true, detail });
  } catch (error) {
    results.push({
      name,
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}

async function get(url, expectedContentType) {
  const response = await fetch(url, {
    headers: { accept: expectedContentType },
    signal: AbortSignal.timeout(8_000),
  });
  assert(response.ok, `HTTP ${response.status}`);
  return response;
}

await check('Backend live', async () => {
  const response = await get(
    `${apiBaseUrl}/api/health/live`,
    'application/json',
  );
  const payload = await response.json();
  assert(payload.status === 'alive', 'Live health status is not alive.');
  return payload.status;
});

await check('Postgres + Redis ready', async () => {
  const response = await get(
    `${apiBaseUrl}/api/health/ready`,
    'application/json',
  );
  const payload = await response.json();
  assert(payload.status === 'ready', 'Ready health status is not ready.');
  assert(
    payload.checks?.database?.status === 'up',
    'PostgreSQL readiness check is not up.',
  );
  assert(
    payload.checks?.redis?.status === 'up',
    'Redis readiness check is not up.',
  );
  return 'database up, redis up';
});

await check('Swagger UI', async () => {
  const response = await get(`${apiBaseUrl}/docs`, 'text/html');
  const html = await response.text();
  assert(html.includes('swagger-ui'), 'Swagger UI markup is missing.');
  return 'available';
});

await check('OpenAPI baseline', async () => {
  const response = await get(`${apiBaseUrl}/docs-json`, 'application/json');
  const document = await response.json();
  const methods = new Set(['get', 'post', 'put', 'patch', 'delete']);
  const operationCount = Object.values(document.paths ?? {}).reduce(
    (total, path) =>
      total +
      Object.keys(path ?? {}).filter((method) => methods.has(method)).length,
    0,
  );
  const schemaCount = Object.keys(document.components?.schemas ?? {}).length;
  assert(
    operationCount === 243 && schemaCount === 119,
    `Expected 243 operations / 119 schemas, received ${operationCount} / ${schemaCount}.`,
  );
  return `${operationCount} operations, ${schemaCount} schemas`;
});

await check('Frontend sign-in', async () => {
  const response = await get(`${webBaseUrl}/auth/sign-in`, 'text/html');
  const html = await response.text();
  assert(html.includes('id="root"'), 'Frontend application root is missing.');
  return 'available';
});

const width = Math.max(...results.map(({ name }) => name.length));
console.log('\nSmartWeb presentation readiness\n');
for (const result of results) {
  const marker = result.ok ? 'PASS' : 'FAIL';
  console.log(`${marker}  ${result.name.padEnd(width)}  ${result.detail}`);
}

const failures = results.filter((result) => !result.ok);
if (failures.length) {
  console.error(
    `\nPresentation preflight failed: ${failures.length} check(s) need attention.`,
  );
  process.exitCode = 1;
} else {
  console.log('\nPresentation preflight passed.');
}
