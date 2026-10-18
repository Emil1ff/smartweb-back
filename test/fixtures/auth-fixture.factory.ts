import { createHash } from 'node:crypto';
import type { PrismaService } from '@/database/prisma.service';

export class AuthFixtureFactory {
  private readonly userIds = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly namespace = process.env.TEST_FIXTURE_NAMESPACE ??
      'auth-e2e',
  ) {}

  credentials(label: string) {
    const normalized = label
      .toLocaleLowerCase('en-US')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 20);
    const suffix = createHash('sha256')
      .update(`${this.namespace}:${normalized}`)
      .digest('hex')
      .slice(0, 12);
    return {
      username: `test_${normalized}_${suffix}`,
      email: `${normalized}.${suffix}@example.test`,
      password: 'Temporary12345!',
    };
  }

  trackUser(userId: string): void {
    this.userIds.add(userId);
  }

  async reset(labels: string[]): Promise<void> {
    const emails = labels.map((label) => this.credentials(label).email);
    const staleUsers = await this.prisma.user.findMany({
      where: { email: { in: emails } },
      select: { id: true },
    });
    for (const { id } of staleUsers) this.userIds.add(id);
    await this.cleanup();
  }

  async cleanup(): Promise<void> {
    const userIds = [...this.userIds];
    if (!userIds.length) return;
    await this.prisma.$transaction(async (tx) => {
      await tx.outboxEvent.deleteMany({
        where: {
          OR: [
            { aggregateId: { in: userIds } },
            ...userIds.map((userId) => ({
              payload: { path: ['userId'], equals: userId },
            })),
          ],
        },
      });
      await tx.auditLog.deleteMany({
        where: {
          OR: [{ userId: { in: userIds } }, { resourceId: { in: userIds } }],
        },
      });
      const accounts = await tx.platformBillingAccount.findMany({
        where: { ownerUserId: { in: userIds } },
        select: { id: true },
      });
      const accountIds = accounts.map(({ id }) => id);
      if (accountIds.length) {
        const workspaceCount = await tx.workspace.count({
          where: { billingAccountId: { in: accountIds } },
        });
        if (workspaceCount)
          throw new Error(
            'Auth fixture cleanup refuses to remove users with workspaces.',
          );
        await tx.platformAccountPayment.deleteMany({
          where: { billingAccountId: { in: accountIds } },
        });
        await tx.platformAccountSubscription.deleteMany({
          where: { billingAccountId: { in: accountIds } },
        });
        await tx.platformBillingAccount.deleteMany({
          where: { id: { in: accountIds } },
        });
      }
      await tx.user.deleteMany({ where: { id: { in: userIds } } });
    });
    this.userIds.clear();
  }
}
