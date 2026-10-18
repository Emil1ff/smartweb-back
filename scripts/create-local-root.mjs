import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

if (process.env.NODE_ENV === 'production') {
  throw new Error('Local Root bootstrap production mühitində işlədilə bilməz.');
}

const email = (process.env.LOCAL_ROOT_EMAIL ?? 'root@smartweb.local')
  .trim()
  .toLowerCase();
const username = (process.env.LOCAL_ROOT_USERNAME ?? 'rootadmin')
  .trim()
  .toLowerCase();
const password = process.env.LOCAL_ROOT_PASSWORD ?? 'SmartWebRoot123!';

if (
  password.length < 12 ||
  !/[A-Za-z]/.test(password) ||
  !/\d/.test(password)
) {
  throw new Error(
    'LOCAL_ROOT_PASSWORD minimum 12 simvol, hərf və rəqəm saxlamalıdır.',
  );
}

const databaseUrl =
  process.env.DATABASE_URL ??
  'postgresql://postgres:1234@127.0.0.1:5433/smart_back';
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: databaseUrl }),
});

try {
  const result = await prisma.$transaction(async (tx) => {
    const rootRole = await tx.role.findFirst({
      where: { isRoot: true, isActive: true },
    });
    const language = await tx.language.findUnique({ where: { code: 'az' } });
    const freePlan = await tx.billingPlan.findFirst({
      where: { code: 'FREE', status: 'ACTIVE' },
    });
    const usernameOwner = await tx.user.findUnique({
      where: { username },
      select: { id: true, email: true },
    });

    if (!rootRole)
      throw new Error(
        'Aktiv Root rolu yoxdur. Əvvəl npm run prisma:seed işlədin.',
      );
    if (!freePlan)
      throw new Error(
        'Aktiv FREE plan yoxdur. Əvvəl npm run prisma:seed işlədin.',
      );
    if (usernameOwner && usernameOwner.email !== email) {
      throw new Error(`“${username}” username-i başqa hesaba aiddir.`);
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const existing = await tx.user.findUnique({
      where: { email },
      select: { id: true },
    });
    const user = existing
      ? await tx.user.update({
          where: { id: existing.id },
          data: {
            username,
            passwordHash,
            emailVerified: true,
            isActive: true,
            isLocked: false,
            lockoutEnd: null,
            failedLoginCount: 0,
            deletedAt: null,
            securityStamp: randomUUID(),
            tokenVersion: { increment: 1 },
          },
        })
      : await tx.user.create({
          data: {
            username,
            email,
            passwordHash,
            emailVerified: true,
            defaultLanguageId: language?.id,
            profile: {
              create: { firstName: 'Root', lastName: 'Administrator' },
            },
            settings: { create: { languageId: language?.id } },
            notificationPreferences: { create: {} },
          },
        });

    const billingAccount = await tx.platformBillingAccount.upsert({
      where: { key: `personal:${user.id}` },
      update: { type: 'PERSONAL', ownerUserId: user.id },
      create: {
        key: `personal:${user.id}`,
        type: 'PERSONAL',
        name: `${user.username} personal`,
        ownerUserId: user.id,
      },
    });
    await tx.platformAccountSubscription.upsert({
      where: { billingAccountId: billingAccount.id },
      update: {},
      create: {
        billingAccountId: billingAccount.id,
        planId: freePlan.id,
        status: 'ACTIVE',
        currentPeriodStart: new Date(),
      },
    });

    await tx.userRole.upsert({
      where: { userId_roleId: { userId: user.id, roleId: rootRole.id } },
      update: {},
      create: {
        userId: user.id,
        roleId: rootRole.id,
        assignedBy: 'local-bootstrap',
      },
    });
    await tx.session.updateMany({
      where: { userId: user.id, isRevoked: false },
      data: {
        isRevoked: true,
        revokedAt: new Date(),
        revokeReason: 'LOCAL_ROOT_RESET',
      },
    });
    await tx.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: 'LOCAL_ROOT_RESET' },
    });

    await tx.auditLog.create({
      data: {
        userId: user.id,
        action: 'DEV_ROOT_BOOTSTRAPPED',
        resource: 'User',
        resourceId: user.id,
        status: 'SUCCESS',
      },
    });
    return {
      id: user.id,
      email: user.email,
      username: user.username,
      role: rootRole.normalizedName,
    };
  });

  console.log(JSON.stringify({ success: true, user: result }, null, 2));
} finally {
  await prisma.$disconnect();
}
