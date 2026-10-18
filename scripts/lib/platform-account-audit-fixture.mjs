export async function grantAuditPlan(prisma, userId, planCode = 'PRO') {
  const [billingAccount, plan] = await Promise.all([
    prisma.platformBillingAccount.findFirst({
      where: { ownerUserId: userId, type: 'PERSONAL' },
      select: { id: true },
    }),
    prisma.billingPlan.findFirst({
      where: { code: planCode, status: 'ACTIVE' },
      select: { id: true },
    }),
  ]);
  if (!billingAccount)
    throw new Error(
      `Registration did not create a personal billing account for ${userId}.`,
    );
  if (!plan) throw new Error(`Seeded ${planCode} billing plan is missing.`);

  await prisma.platformAccountSubscription.update({
    where: { billingAccountId: billingAccount.id },
    data: {
      planId: plan.id,
      status: 'ACTIVE',
      currentPeriodStart: new Date(),
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
    },
  });
}

export async function cleanupAuditBillingAccounts(prisma, userIds) {
  if (!userIds.length) return;
  const accountIds = (
    await prisma.platformBillingAccount.findMany({
      where: { ownerUserId: { in: userIds }, type: 'PERSONAL' },
      select: { id: true },
    })
  ).map(({ id }) => id);
  if (!accountIds.length) return;

  await prisma.platformAccountPayment.deleteMany({
    where: { billingAccountId: { in: accountIds } },
  });
  await prisma.platformAccountSubscription.deleteMany({
    where: { billingAccountId: { in: accountIds } },
  });
  await prisma.platformBillingAccount.deleteMany({
    where: { id: { in: accountIds } },
  });
}
