import 'dotenv/config';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

const require = createRequire(import.meta.url);
const {
  DataRetentionService,
} = require('../dist/src/modules/system/data-retention.service.js');
const baseUrl =
  process.env.PRODUCTION_FOUNDATION_AUDIT_BASE_URL ??
  'http://127.0.0.1:3000/api';
const retentionDatabaseUrl = process.env.RETENTION_AUDIT_DATABASE_URL;
if (!retentionDatabaseUrl)
  throw new Error(
    'RETENTION_AUDIT_DATABASE_URL is required and must point to an isolated audit database.',
  );
const retentionDatabaseName = new URL(retentionDatabaseUrl).pathname
  .replace(/^\//, '')
  .toLowerCase();
if (
  !retentionDatabaseName.includes('audit') ||
  retentionDatabaseUrl === process.env.DATABASE_URL
)
  throw new Error(
    'RETENTION_AUDIT_DATABASE_URL must be different from DATABASE_URL and its database name must include "audit".',
  );
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
const retentionPrisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: retentionDatabaseUrl }),
});
const runId = `${Date.now()}-${randomUUID().slice(0, 8)}`;
const ids = {
  user: undefined,
  billingAccount: undefined,
  workspace: undefined,
  application: undefined,
};
let checks = 0;

function pass(message) {
  checks += 1;
  console.log(`PASS ${message}`);
}

function assert(condition, message, details) {
  if (!condition)
    throw new Error(
      `${message}${details ? `: ${JSON.stringify(details)}` : ''}`,
    );
  pass(message);
}

async function health(path) {
  const response = await fetch(`${baseUrl}${path}`, {
    headers: { 'x-request-id': `foundation-${runId}` },
  });
  const payload = await response.json();
  assert(response.status === 200, `${path} returns HTTP 200`, payload);
  return payload;
}

async function waitForPublished(id, timeoutMs = 6_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const event = await prisma.outboxEvent.findUnique({ where: { id } });
    if (event?.publishedAt) return event;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return prisma.outboxEvent.findUnique({ where: { id } });
}

async function auditHealth() {
  const live = await health('/health/live');
  assert(live.status === 'alive', 'liveness reports alive');
  const ready = await health('/health/ready');
  assert(ready.status === 'ready', 'readiness reports ready');
  assert(
    ready.checks?.database?.status === 'up',
    'readiness checks PostgreSQL',
  );
  assert(ready.checks?.redis?.status === 'up', 'readiness checks Redis');
}

async function auditOutbox() {
  const stale = await prisma.outboxEvent.create({
    data: {
      eventType: 'audit.foundation.stale-lock.v1',
      aggregateType: 'ProductionFoundationAudit',
      aggregateId: runId,
      payload: { runId },
      lockedAt: new Date(Date.now() - 10 * 60_000),
      lockedBy: 'dead-instance',
    },
  });
  const recovered = await waitForPublished(stale.id);
  assert(Boolean(recovered?.publishedAt), 'stale outbox lock is recovered');
  assert(recovered?.attempts === 1, 'recovered event is acknowledged once');
  assert(
    recovered?.lockedAt === null && recovered?.lockedBy === null,
    'acknowledgement releases event lock',
  );

  const future = await prisma.outboxEvent.create({
    data: {
      eventType: 'audit.foundation.scheduled.v1',
      aggregateType: 'ProductionFoundationAudit',
      aggregateId: runId,
      payload: { runId },
      availableAt: new Date(Date.now() + 60_000),
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  const premature = await prisma.outboxEvent.findUnique({
    where: { id: future.id },
  });
  assert(
    premature?.publishedAt === null,
    'future outbox event is not published early',
  );
  await prisma.outboxEvent.update({
    where: { id: future.id },
    data: { availableAt: new Date() },
  });
  const published = await waitForPublished(future.id);
  assert(
    Boolean(published?.publishedAt),
    'available outbox event is published',
  );
  assert(published?.attempts === 1, 'available event is acknowledged once');
}

async function createRetentionFixtures() {
  const db = retentionPrisma;
  const stale = new Date(Date.now() - 2 * 24 * 60 * 60_000);
  const future = new Date(Date.now() + 24 * 60 * 60_000);
  const freePlan = await db.billingPlan.findUnique({ where: { code: 'FREE' } });
  if (!freePlan)
    throw new Error('Retention audit requires the seeded FREE plan.');
  const user = await db.user.create({
    data: {
      username: `foundation_${runId}`.replaceAll('-', '_'),
      email: `foundation.${runId}@example.test`,
    },
  });
  ids.user = user.id;
  const billingAccount = await db.platformBillingAccount.create({
    data: {
      key: `personal:${user.id}`,
      type: 'PERSONAL',
      name: `${user.username} personal`,
      ownerUserId: user.id,
      subscription: {
        create: {
          planId: freePlan.id,
          status: 'ACTIVE',
          currentPeriodStart: new Date(),
        },
      },
    },
  });
  ids.billingAccount = billingAccount.id;
  const workspace = await db.workspace.create({
    data: {
      billingAccountId: billingAccount.id,
      name: `Foundation ${runId}`,
      slug: `foundation-${runId}`,
      type: 'COMPANY',
      createdBy: user.id,
    },
  });
  ids.workspace = workspace.id;
  const application = await db.application.create({
    data: {
      workspaceId: workspace.id,
      name: `Foundation ${runId}`,
      slug: `foundation-${runId}`,
      createdBy: user.id,
    },
  });
  ids.application = application.id;

  const staleSession = await db.session.create({
    data: { userId: user.id, expiresAt: stale, createdAt: stale },
  });
  const activeSession = await db.session.create({
    data: { userId: user.id, expiresAt: future },
  });
  const staleRefresh = await db.refreshToken.create({
    data: {
      userId: user.id,
      sessionId: staleSession.id,
      tokenHash: `stale-refresh-${runId}`,
      expiresAt: stale,
      createdAt: stale,
    },
  });
  const activeRefresh = await db.refreshToken.create({
    data: {
      userId: user.id,
      sessionId: activeSession.id,
      tokenHash: `active-refresh-${runId}`,
      expiresAt: future,
    },
  });
  const staleEmail = await db.emailVerificationToken.create({
    data: {
      userId: user.id,
      tokenHash: `stale-email-${runId}`,
      expiresAt: stale,
      createdAt: stale,
      usedAt: stale,
    },
  });
  const activeEmail = await db.emailVerificationToken.create({
    data: {
      userId: user.id,
      tokenHash: `active-email-${runId}`,
      expiresAt: future,
    },
  });
  const staleReset = await db.passwordResetToken.create({
    data: {
      userId: user.id,
      tokenHash: `stale-reset-${runId}`,
      expiresAt: stale,
      createdAt: stale,
      usedAt: stale,
    },
  });
  const activeReset = await db.passwordResetToken.create({
    data: {
      userId: user.id,
      tokenHash: `active-reset-${runId}`,
      expiresAt: future,
    },
  });
  const staleBlacklist = await db.blacklistedToken.create({
    data: {
      jwtId: `stale-blacklist-${runId}`,
      userId: user.id,
      expiresAt: stale,
    },
  });
  const activeBlacklist = await db.blacklistedToken.create({
    data: {
      jwtId: `active-blacklist-${runId}`,
      userId: user.id,
      expiresAt: future,
    },
  });
  const stalePreview = await db.previewToken.create({
    data: {
      applicationId: application.id,
      tokenHash: `stale-preview-${runId}`,
      draftRevision: 1,
      createdBy: user.id,
      expiresAt: stale,
      createdAt: stale,
    },
  });
  const activePreview = await db.previewToken.create({
    data: {
      applicationId: application.id,
      tokenHash: `active-preview-${runId}`,
      draftRevision: 1,
      createdBy: user.id,
      expiresAt: future,
    },
  });
  const staleWorkspaceInvite = await db.workspaceInvitation.create({
    data: {
      workspaceId: workspace.id,
      email: `stale.workspace.${runId}@example.test`,
      tokenHash: `stale-workspace-${runId}`,
      invitedBy: user.id,
      expiresAt: stale,
      createdAt: stale,
    },
  });
  const activeWorkspaceInvite = await db.workspaceInvitation.create({
    data: {
      workspaceId: workspace.id,
      email: `active.workspace.${runId}@example.test`,
      tokenHash: `active-workspace-${runId}`,
      invitedBy: user.id,
      expiresAt: future,
    },
  });
  const staleApplicationInvite = await db.applicationInvitation.create({
    data: {
      applicationId: application.id,
      email: `stale.application.${runId}@example.test`,
      tokenHash: `stale-application-${runId}`,
      invitedBy: user.id,
      expiresAt: stale,
      createdAt: stale,
    },
  });
  const activeApplicationInvite = await db.applicationInvitation.create({
    data: {
      applicationId: application.id,
      email: `active.application.${runId}@example.test`,
      tokenHash: `active-application-${runId}`,
      invitedBy: user.id,
      expiresAt: future,
    },
  });
  const staleLogin = await db.loginHistory.create({
    data: { userId: user.id, createdAt: stale },
  });
  const activeLogin = await db.loginHistory.create({
    data: { userId: user.id },
  });
  const staleAudit = await db.auditLog.create({
    data: { userId: user.id, action: 'FOUNDATION_STALE', createdAt: stale },
  });
  const activeAudit = await db.auditLog.create({
    data: { userId: user.id, action: 'FOUNDATION_ACTIVE' },
  });
  const staleFile = await db.fileAsset.create({
    data: {
      workspaceId: workspace.id,
      applicationId: application.id,
      storageKey: `foundation/${runId}/stale`,
      originalName: 'stale.txt',
      mimeType: 'text/plain',
      sizeBytes: 1,
      checksum: 'stale',
      status: 'DELETED',
      createdBy: user.id,
      createdAt: stale,
      deletedAt: stale,
    },
  });
  const activeFile = await db.fileAsset.create({
    data: {
      workspaceId: workspace.id,
      applicationId: application.id,
      storageKey: `foundation/${runId}/active`,
      originalName: 'active.txt',
      mimeType: 'text/plain',
      sizeBytes: 1,
      checksum: 'active',
      status: 'READY',
      createdBy: user.id,
    },
  });
  const staleOutbox = await db.outboxEvent.create({
    data: {
      eventType: 'audit.foundation.retention.stale.v1',
      aggregateType: 'ProductionFoundationAudit',
      aggregateId: runId,
      payload: {},
      occurredAt: stale,
      publishedAt: stale,
    },
  });

  return {
    stale: [
      ['session', staleSession.id],
      ['refreshToken', staleRefresh.id],
      ['emailVerificationToken', staleEmail.id],
      ['passwordResetToken', staleReset.id],
      ['blacklistedToken', staleBlacklist.id],
      ['previewToken', stalePreview.id],
      ['workspaceInvitation', staleWorkspaceInvite.id],
      ['applicationInvitation', staleApplicationInvite.id],
      ['loginHistory', staleLogin.id],
      ['auditLog', staleAudit.id],
      ['fileAsset', staleFile.id],
      ['outboxEvent', staleOutbox.id],
    ],
    active: [
      ['session', activeSession.id],
      ['refreshToken', activeRefresh.id],
      ['emailVerificationToken', activeEmail.id],
      ['passwordResetToken', activeReset.id],
      ['blacklistedToken', activeBlacklist.id],
      ['previewToken', activePreview.id],
      ['workspaceInvitation', activeWorkspaceInvite.id],
      ['applicationInvitation', activeApplicationInvite.id],
      ['loginHistory', activeLogin.id],
      ['auditLog', activeAudit.id],
      ['fileAsset', activeFile.id],
    ],
  };
}

async function auditRetention() {
  const fixtures = await createRetentionFixtures();
  const oneDayKeys = new Set([
    'RETENTION_AUTH_DAYS',
    'RETENTION_INVITATION_DAYS',
    'RETENTION_PREVIEW_DAYS',
    'RETENTION_OUTBOX_DAYS',
    'RETENTION_AUDIT_DAYS',
    'RETENTION_LOGIN_HISTORY_DAYS',
    'RETENTION_DELETED_FILE_DAYS',
  ]);
  const config = {
    get: (key, fallback) => (oneDayKeys.has(key) ? '1' : fallback),
  };
  const retention = new DataRetentionService(retentionPrisma, config);
  const counts = await retention.runNow();
  assert(
    Object.values(counts).some((count) => count > 0),
    'retention job removes stale records',
    counts,
  );
  for (const [model, id] of fixtures.stale) {
    const row = await retentionPrisma[model].findUnique({ where: { id } });
    assert(row === null, `retention removes stale ${model}`);
  }
  for (const [model, id] of fixtures.active) {
    const row = await retentionPrisma[model].findUnique({ where: { id } });
    assert(Boolean(row), `retention preserves active ${model}`);
  }
}

async function cleanup() {
  await prisma.outboxEvent.deleteMany({
    where: { aggregateType: 'ProductionFoundationAudit', aggregateId: runId },
  });
  if (ids.workspace)
    await retentionPrisma.workspace.deleteMany({
      where: { id: ids.workspace },
    });
  if (ids.billingAccount) {
    await retentionPrisma.platformAccountPayment.deleteMany({
      where: { billingAccountId: ids.billingAccount },
    });
    await retentionPrisma.platformAccountSubscription.deleteMany({
      where: { billingAccountId: ids.billingAccount },
    });
    await retentionPrisma.platformBillingAccount.deleteMany({
      where: { id: ids.billingAccount },
    });
  }
  if (ids.user)
    await retentionPrisma.user.deleteMany({ where: { id: ids.user } });
}

try {
  await auditHealth();
  await auditOutbox();
  await auditRetention();
  console.log(`\nProduction foundation audit passed (${checks} checks).`);
} finally {
  await cleanup().catch((error) =>
    console.error(
      `Cleanup warning: ${error instanceof Error ? error.message : error}`,
    ),
  );
  await prisma.$disconnect();
  await retentionPrisma.$disconnect();
}
