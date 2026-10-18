import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

const baseUrl = process.env.API_AUDIT_BASE_URL ?? 'http://127.0.0.1:3010/api';
const databaseUrl =
  process.env.DATABASE_URL ??
  'postgresql://postgres:1234@127.0.0.1:5433/smart_back';
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: databaseUrl }),
});
const suffix = randomUUID().replaceAll('-', '').slice(0, 12);
const email = `billing-audit-${suffix}@smartweb.local`;
let userId;
let workspaceId;
let billingAccountId;

async function request(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
  const payload = await response.json();
  return { response, payload };
}

try {
  const registered = await request('/az/auth/register', {
    method: 'POST',
    body: {
      username: `billing_${suffix}`,
      email,
      password: 'SmartWebAudit123!',
      firstName: 'Billing',
      lastName: 'Audit',
    },
  });
  if (!registered.response.ok)
    throw new Error(`register: ${JSON.stringify(registered.payload)}`);
  userId = registered.payload.data.user.id;
  const token = registered.payload.data.tokens.accessToken;

  const overview = await request('/az/billing/me', { token });
  billingAccountId = overview.payload.data.billingAccount.id;
  if (overview.payload.data.effectivePlan.code !== 'FREE')
    throw new Error('New account did not receive FREE automatically.');

  const workspaceInput = {
    name: `Billing Audit ${suffix}`,
    type: 'PERSONAL',
    panelMode: 'MULTIPLE',
  };
  const blocked = await request('/az/workspaces', {
    method: 'POST',
    token,
    body: workspaceInput,
  });
  if (
    blocked.response.status !== 402 ||
    blocked.payload.code !== 'MULTI_PANEL_PLAN_REQUIRED'
  )
    throw new Error(
      `FREE multi-panel was not blocked: ${JSON.stringify(blocked.payload)}`,
    );

  const checkout = await request('/az/billing/me/checkout', {
    method: 'POST',
    token,
    body: {
      planCode: 'PRO',
      providerKey: 'MANUAL',
      idempotencyKey: randomUUID(),
    },
  });
  if (
    !checkout.response.ok ||
    !checkout.payload.data.simulated ||
    !checkout.payload.data.returnReady
  )
    throw new Error(
      `test checkout failed: ${JSON.stringify(checkout.payload)}`,
    );

  const created = await request('/az/workspaces', {
    method: 'POST',
    token,
    body: workspaceInput,
  });
  if (!created.response.ok)
    throw new Error(
      `paid multi-panel create: ${JSON.stringify(created.payload)}`,
    );
  workspaceId = created.payload.data.workspace.id;

  console.log('platform account billing audit: PASS');
  console.log(
    'FREE auto-assignment -> multi-panel 402 -> simulated PRO checkout -> multi-panel create',
  );
} finally {
  if (workspaceId)
    await prisma.workspace
      .delete({ where: { id: workspaceId } })
      .catch(() => undefined);
  if (billingAccountId) {
    await prisma.platformAccountPayment
      .deleteMany({ where: { billingAccountId } })
      .catch(() => undefined);
    await prisma.platformAccountSubscription
      .deleteMany({ where: { billingAccountId } })
      .catch(() => undefined);
    await prisma.platformBillingAccount
      .deleteMany({ where: { id: billingAccountId } })
      .catch(() => undefined);
  }
  if (userId)
    await prisma.user.delete({ where: { id: userId } }).catch(() => undefined);
  await prisma.$disconnect();
}
