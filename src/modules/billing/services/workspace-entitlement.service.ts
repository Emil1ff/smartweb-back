import { Injectable } from '@nestjs/common';
import { BillingPlanStatus, WorkspaceSubscriptionStatus } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';

type EntitlementMap = Record<string, unknown>;

@Injectable()
export class WorkspaceEntitlementService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(workspaceId: string) {
    const now = new Date();
    const subscription = await this.prisma.workspaceSubscription.findFirst({
      where: {
        workspaceId,
        status: {
          in: [
            WorkspaceSubscriptionStatus.ACTIVE,
            WorkspaceSubscriptionStatus.TRIALING,
          ],
        },
        OR: [{ currentPeriodEnd: null }, { currentPeriodEnd: { gt: now } }],
      },
      include: { plan: true },
    });
    const plan =
      subscription?.plan ??
      (await this.prisma.billingPlan.findFirst({
        where: { code: 'FREE', status: BillingPlanStatus.ACTIVE },
      }));
    return {
      plan,
      subscription,
      entitlements: (plan?.entitlements ?? {}) as EntitlementMap,
    };
  }

  async allows(workspaceId: string, key: string, fallback = false) {
    const { entitlements } = await this.resolve(workspaceId);
    const value = this.read(entitlements, key);
    return typeof value === 'boolean' ? value : fallback;
  }

  async limit(workspaceId: string, key: string, fallback = 0) {
    const { entitlements } = await this.resolve(workspaceId);
    const value = this.read(entitlements, key);
    return typeof value === 'number' && Number.isFinite(value)
      ? value
      : fallback;
  }

  private read(source: EntitlementMap, path: string): unknown {
    return path.split('.').reduce<unknown>((value, segment) => {
      if (!value || typeof value !== 'object' || Array.isArray(value))
        return undefined;
      return (value as EntitlementMap)[segment];
    }, source);
  }
}
