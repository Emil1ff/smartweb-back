import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { PERMISSION_REGISTRY } from './permission.registry';

const databaseUrl =
  process.env.DATABASE_URL ??
  'postgresql://postgres:1234@127.0.0.1:5433/smart_back';
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: databaseUrl }),
});

async function main(): Promise<void> {
  const languages = [
    { code: 'az', name: 'Azərbaycan', isDefault: true },
    { code: 'en', name: 'English', isDefault: false },
    { code: 'ru', name: 'Русский', isDefault: false },
  ];
  for (const language of languages) {
    await prisma.language.upsert({
      where: { code: language.code },
      update: language,
      create: language,
    });
  }

  const roles = [
    {
      name: 'Root',
      normalizedName: 'ROOT',
      priority: 1000,
      isSystem: true,
      isRoot: true,
      isDefault: false,
    },
    {
      name: 'Admin',
      normalizedName: 'ADMIN',
      priority: 900,
      isSystem: true,
      isRoot: false,
      isDefault: false,
    },
    {
      name: 'Customer',
      normalizedName: 'CUSTOMER',
      priority: 100,
      isSystem: true,
      isRoot: false,
      isDefault: true,
    },
  ];
  for (const role of roles) {
    await prisma.role.upsert({
      where: { normalizedName: role.normalizedName },
      update: role,
      create: role,
    });
  }

  const registryCodes: string[] = [];
  for (const entry of PERMISSION_REGISTRY) {
    const moduleRecord = await prisma.module.upsert({
      where: { code: entry.code },
      update: {
        name: entry.name,
        icon: entry.icon,
        order: entry.order,
        isSystem: true,
        isActive: true,
      },
      create: {
        code: entry.code,
        name: entry.name,
        icon: entry.icon,
        order: entry.order,
        isSystem: true,
      },
    });
    for (const permission of entry.permissions) {
      registryCodes.push(permission.code);
      await prisma.permission.upsert({
        where: { code: permission.code },
        update: {
          moduleId: moduleRecord.id,
          name: permission.name,
          action: permission.action,
          group: permission.group,
          isSystem: true,
          isActive: true,
          deprecatedAt: null,
        },
        create: {
          moduleId: moduleRecord.id,
          code: permission.code,
          name: permission.name,
          action: permission.action,
          group: permission.group,
          isSystem: true,
        },
      });
    }
  }

  await prisma.permission.updateMany({
    where: { isSystem: true, code: { notIn: registryCodes } },
    data: { isActive: false, deprecatedAt: new Date() },
  });

  const adminRole = await prisma.role.findUnique({
    where: { normalizedName: 'ADMIN' },
  });
  const systemPermissions = await prisma.permission.findMany({
    where: { code: { in: registryCodes }, isActive: true },
    select: { id: true },
  });
  if (adminRole) {
    await prisma.rolePermission.createMany({
      data: systemPermissions.map(({ id }) => ({
        roleId: adminRole.id,
        permissionId: id,
      })),
      skipDuplicates: true,
    });
  }

  const freePlan = await prisma.billingPlan.upsert({
    where: { code: 'FREE' },
    update: {
      name: 'Free',
      description: 'SmartWeb-in əsas imkanlarını sınamaq üçün başlanğıc plan.',
      amountMinor: 0,
      currency: 'AZN',
      interval: 'MONTHLY',
      status: 'ACTIVE',
      isPublic: true,
      isSystem: true,
      entitlements: {
        workspaces: { max: 1 },
        applications: { max: 1 },
        application_panels: { max: 1 },
        multi_panel: { enabled: false },
        landing: { enabled: true, max: 1 },
        custom_domain: { enabled: false, max: 0 },
        team_members: { max: 2 },
        storage_mb: { max: 250 },
      },
    },
    create: {
      code: 'FREE',
      name: 'Free',
      description: 'SmartWeb-in əsas imkanlarını sınamaq üçün başlanğıc plan.',
      amountMinor: 0,
      currency: 'AZN',
      interval: 'MONTHLY',
      status: 'ACTIVE',
      isPublic: true,
      isSystem: true,
      entitlements: {
        workspaces: { max: 1 },
        applications: { max: 1 },
        application_panels: { max: 1 },
        multi_panel: { enabled: false },
        landing: { enabled: true, max: 1 },
        custom_domain: { enabled: false, max: 0 },
        team_members: { max: 2 },
        storage_mb: { max: 250 },
      },
    },
  });

  await prisma.billingPlan.upsert({
    where: { code: 'PRO' },
    update: {
      name: 'Pro',
      description:
        'Komanda, çoxpanel və xüsusi domen tələb edən canlı layihələr üçün.',
      amountMinor: 2900,
      currency: 'AZN',
      interval: 'MONTHLY',
      status: 'ACTIVE',
      isPublic: true,
      entitlements: {
        workspaces: { max: 10 },
        applications: { max: 20 },
        application_panels: { max: 20 },
        multi_panel: { enabled: true },
        landing: { enabled: true, max: 20 },
        custom_domain: { enabled: true, max: 3 },
        team_members: { max: 25 },
        storage_mb: { max: 10240 },
        audit_retention_days: 365,
      },
    },
    create: {
      code: 'PRO',
      name: 'Pro',
      description:
        'Komanda, çoxpanel və xüsusi domen tələb edən canlı layihələr üçün.',
      amountMinor: 2900,
      currency: 'AZN',
      interval: 'MONTHLY',
      status: 'ACTIVE',
      isPublic: true,
      entitlements: {
        workspaces: { max: 10 },
        applications: { max: 20 },
        application_panels: { max: 20 },
        multi_panel: { enabled: true },
        landing: { enabled: true, max: 20 },
        custom_domain: { enabled: true, max: 3 },
        team_members: { max: 25 },
        storage_mb: { max: 10240 },
        audit_retention_days: 365,
      },
    },
  });

  await prisma.platformPaymentProvider.upsert({
    where: { key: 'MANUAL' },
    update: {
      displayName: 'Manual payment',
      mode: 'TEST',
      status: 'ACTIVE',
      publicConfig: {
        instructions:
          'Ödəniş istinad kodunu qeyd edin. Root təsdiq etdikdən sonra plan aktivləşəcək.',
      },
      lastErrorCode: null,
    },
    create: {
      key: 'MANUAL',
      displayName: 'Manual payment',
      mode: 'TEST',
      status: 'ACTIVE',
      publicConfig: {
        instructions:
          'Ödəniş istinad kodunu qeyd edin. Root təsdiq etdikdən sonra plan aktivləşəcək.',
      },
    },
  });

  const users = await prisma.user.findMany({
    select: { id: true, username: true },
    orderBy: { createdAt: 'asc' },
  });
  for (const user of users) {
    const account = await prisma.platformBillingAccount.upsert({
      where: { key: `personal:${user.id}` },
      update: { type: 'PERSONAL', ownerUserId: user.id },
      create: {
        key: `personal:${user.id}`,
        type: 'PERSONAL',
        name: `${user.username} personal`,
        ownerUserId: user.id,
      },
    });
    await prisma.platformAccountSubscription.upsert({
      where: { billingAccountId: account.id },
      update: {},
      create: {
        billingAccountId: account.id,
        planId: freePlan.id,
        status: 'ACTIVE',
        currentPeriodStart: new Date(),
      },
    });
  }
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (error: unknown) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
