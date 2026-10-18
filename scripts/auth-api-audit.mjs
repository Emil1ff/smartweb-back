import 'dotenv/config';
import { createHash } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { authenticator } from 'otplib';
import Redis from 'ioredis';
import { cleanupAuditBillingAccounts } from './lib/platform-account-audit-fixture.mjs';

const baseUrl = process.env.AUTH_AUDIT_BASE_URL ?? 'http://127.0.0.1:3000/api';
const runId = Date.now().toString().slice(-8);
const email = `auth.audit.${runId}@example.test`;
const username = `authaudit${runId}`;
const password = 'AuthAudit123!';
const resetPassword = 'AuthAudit456!';
const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString:
      process.env.DATABASE_URL ??
      'postgresql://postgres:1234@127.0.0.1:5433/smart_back',
  }),
});
const redis = new Redis({
  host: process.env.REDIS_HOST ?? '127.0.0.1',
  port: Number(process.env.REDIS_PORT ?? 6379),
  maxRetriesPerRequest: 2,
});
const checks = [];
const aggregateIds = new Set();
let userId;

function assert(condition, message, details) {
  if (!condition)
    throw new Error(
      `${message}${details ? `: ${JSON.stringify(details)}` : ''}`,
    );
}
function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

async function request(
  method,
  path,
  { token, body, headers, expected = [200], redirect = 'follow' } = {},
) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    redirect,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
      'x-request-id': `auth-audit-${runId}`,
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
  assert(passed, `Unexpected status for ${method} ${path}`, payload);
  return payload;
}

async function cleanup() {
  const user = userId
    ? { id: userId }
    : await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (!user) return;
  const sessionIds = (
    await prisma.session.findMany({
      where: { userId: user.id },
      select: { id: true },
    })
  ).map((session) => session.id);
  await prisma.outboxEvent.deleteMany({
    where: { aggregateId: { in: [user.id, ...sessionIds, ...aggregateIds] } },
  });
  await prisma.auditLog.deleteMany({
    where: { OR: [{ userId: user.id }, { resourceId: user.id }] },
  });
  await cleanupAuditBillingAccounts(prisma, [user.id]);
  await prisma.user.deleteMany({ where: { id: user.id } });
}

async function main() {
  await cleanup();
  const registered = await request('POST', '/az/auth/register', {
    expected: [201],
    body: { username, email, password, firstName: 'Auth', lastName: 'Audit' },
  });
  userId = registered.data.user.id;
  aggregateIds.add(registered.data.tokens.sessionId);
  let accessToken = registered.data.tokens.accessToken;
  let refreshToken = registered.data.tokens.refreshToken;

  await request('POST', '/az/auth/verify-email/request', {
    expected: [202],
    body: { email },
  });
  const activeVerification = await prisma.emailVerificationToken.findFirst({
    where: { userId, usedAt: null, supersededAt: null },
  });
  assert(activeVerification, 'Verification request did not persist a token');
  const verificationToken = `verify-${runId}-${'x'.repeat(32)}`;
  await prisma.emailVerificationToken.update({
    where: { id: activeVerification.id },
    data: {
      tokenHash: hash(verificationToken),
      expiresAt: new Date(Date.now() + 300_000),
    },
  });
  await request('POST', '/az/auth/verify-email/confirm', {
    body: { token: verificationToken },
  });
  const verifiedUser = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { emailVerified: true },
  });
  assert(verifiedUser.emailVerified, 'Email was not marked verified');

  await request('POST', '/en/auth/forgot-password', {
    expected: [202],
    body: { email },
  });
  const activePasswordReset = await prisma.passwordResetToken.findFirst({
    where: { userId, usedAt: null, supersededAt: null },
  });
  assert(activePasswordReset, 'Forgot password did not persist a token');
  const passwordToken = `reset-${runId}-${'y'.repeat(32)}`;
  await prisma.passwordResetToken.update({
    where: { id: activePasswordReset.id },
    data: {
      tokenHash: hash(passwordToken),
      expiresAt: new Date(Date.now() + 300_000),
    },
  });
  await request('POST', '/az/auth/reset-password', {
    body: { token: passwordToken, newPassword: resetPassword },
  });
  await request('POST', '/az/auth/login', {
    expected: [401],
    body: { identifier: email, password },
  });
  const loggedIn = await request('POST', '/az/auth/login', {
    body: {
      identifier: email,
      password: resetPassword,
      device: { platform: 'Windows', deviceType: 'desktop' },
    },
  });
  aggregateIds.add(loggedIn.data.tokens.sessionId);
  accessToken = loggedIn.data.tokens.accessToken;
  refreshToken = loggedIn.data.tokens.refreshToken;

  await request('GET', '/az/auth/me', { token: accessToken });
  await request('GET', '/az/auth/sessions', { token: accessToken });
  const refreshed = await request('POST', '/ru/auth/refresh', {
    body: { refreshToken },
  });
  aggregateIds.add(refreshed.data.tokens.sessionId);
  accessToken = refreshed.data.tokens.accessToken;
  refreshToken = refreshed.data.tokens.refreshToken;

  const qrCreated = await request('POST', '/az/auth/qr/sessions', {
    expected: [201],
    body: { device: { platform: 'Chrome', deviceType: 'desktop' } },
  });
  aggregateIds.add(qrCreated.data.challengeId);
  const challengeToken = new URL(qrCreated.data.qrPayload).searchParams.get(
    'token',
  );
  await request('POST', '/az/auth/qr/scan', {
    token: accessToken,
    body: { challengeToken },
  });
  await request('POST', '/az/auth/qr/approve', {
    token: accessToken,
    body: { challengeToken },
  });
  const qrLogin = await request('POST', '/az/auth/qr/exchange', {
    body: {
      challengeId: qrCreated.data.challengeId,
      browserSecret: qrCreated.data.browserSecret,
    },
  });
  aggregateIds.add(qrLogin.data.tokens.sessionId);
  await request('POST', '/az/auth/logout', {
    token: qrLogin.data.tokens.accessToken,
    body: { refreshToken: qrLogin.data.tokens.refreshToken },
  });

  const setup = await request('POST', '/az/auth/2fa/setup', {
    token: accessToken,
  });
  const enabled = await request('POST', '/az/auth/2fa/enable', {
    token: accessToken,
    body: { code: authenticator.generate(setup.data.secret) },
  });
  assert(
    enabled.data.recoveryCodes.length === 10,
    'Expected 10 recovery codes',
  );
  const challenged = await request('POST', '/az/auth/login', {
    body: { identifier: email, password: resetPassword },
  });
  assert(
    challenged.data.requiresTwoFactor,
    'Login did not return a 2FA challenge',
  );
  const verified = await request('POST', '/az/auth/2fa/login-verify', {
    body: {
      challengeToken: challenged.data.challengeToken,
      code: enabled.data.recoveryCodes[0],
    },
  });
  aggregateIds.add(verified.data.tokens.sessionId);
  accessToken = verified.data.tokens.accessToken;
  const regenerated = await request(
    'POST',
    '/az/auth/2fa/recovery-codes/regenerate',
    {
      token: accessToken,
      body: {
        password: resetPassword,
        code: authenticator.generate(setup.data.secret),
      },
    },
  );
  assert(
    regenerated.data.recoveryCodes.length === 10,
    'Recovery code regeneration failed',
  );
  await request('POST', '/az/auth/2fa/disable', {
    token: accessToken,
    body: { password: resetPassword, code: regenerated.data.recoveryCodes[0] },
  });

  const finalLogin = await request('POST', '/az/auth/login', {
    body: { identifier: email, password: resetPassword },
  });
  aggregateIds.add(finalLogin.data.tokens.sessionId);
  accessToken = finalLogin.data.tokens.accessToken;
  await request('GET', '/az/auth/audit?limit=100', { token: accessToken });
  const handoffTicket = `oauth-handoff-${runId}-${'z'.repeat(32)}`;
  await redis.set(
    `auth:oauth:google:handoff:${hash(handoffTicket)}`,
    JSON.stringify(finalLogin),
    'EX',
    60,
  );
  await request('POST', '/az/auth/google/exchange', {
    body: { ticket: handoffTicket },
  });
  await request('POST', '/az/auth/google/exchange', {
    expected: [401],
    body: { ticket: handoffTicket },
  });
  if (process.env.GOOGLE_OAUTH_ENABLED !== 'true')
    await request('GET', '/az/auth/google', {
      expected: [503],
      redirect: 'manual',
    });
  await request('POST', '/az/auth/logout-all', { token: accessToken });
  await request('GET', '/az/auth/me', { token: accessToken, expected: [401] });
  console.log(
    `SUMMARY ${checks.filter((check) => check.passed).length}/${checks.length} auth checks passed`,
  );
}

try {
  await main();
} finally {
  await cleanup();
  await redis.quit();
  await prisma.$disconnect();
}
