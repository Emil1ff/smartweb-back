import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import {
  BillingPlanStatus,
  WorkspaceMemberRole,
  WorkspaceSubscriptionStatus,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';

type EntitlementMap = Record<string, unknown>;

@Injectable()
export class WorkspaceEntitlementService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(workspaceId: string) {
    const owner = await this.prisma.workspaceMembership.findFirst({
      where: {
        workspaceId,
        role: WorkspaceMemberRole.OWNER,
        isActive: true,
      },
      orderBy: { joinedAt: 'asc' },
      select: { userId: true },
    });
    if (!owner) return this.freeFallback();
    return this.resolveAccount(owner.userId);
  }

  async resolveAccount(userId: string) {
    const now = new Date();
    const subscription =
      await this.prisma.platformAccountSubscription.findFirst({
        where: {
          userId,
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
    if (!subscription) return this.freeFallback();
    return {
      plan: subscription.plan,
      subscription,
      entitlements: (subscription.plan.entitlements ?? {}) as EntitlementMap,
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

  async assertWithinLimit(
    workspaceId: string,
    key: string,
    currentCount: number,
    code: string,
    message: string,
  ) {
    const maximum = await this.limit(workspaceId, key, 0);
    if (currentCount >= maximum)
      throw new HttpException(
        {
          code,
          message,
          checks: { key, currentCount, maximum },
        },
        HttpStatus.PAYMENT_REQUIRED,
      );
  }

  async assertFeatureEnabled(
    workspaceId: string,
    key: string,
    code: string,
    message: string,
    fallback = false,
  ) {
    if (await this.allows(workspaceId, key, fallback)) return;
    throw new HttpException(
      {
        code,
        message,
        checks: { key, enabled: false },
      },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }

  async assertAccountWorkspaceQuota(userId: string) {
    const owned = await this.prisma.workspace.count({
      where: {
        deletedAt: null,
        memberships: {
          some: {
            userId,
            role: WorkspaceMemberRole.OWNER,
            isActive: true,
          },
        },
      },
    });
    const maximum = await this.accountWorkspaceLimit(userId);
    if (owned >= maximum)
      throw new HttpException(
        {
          code: 'WORKSPACE_PLAN_LIMIT_REACHED',
          message:
            'Pulsuz planda yalnız 1 iş sahəsi yarada bilərsiniz. Əlavə iş sahəsi üçün planı yüksəldin.',
          checks: { key: 'workspaces.max', currentCount: owned, maximum },
        },
        HttpStatus.PAYMENT_REQUIRED,
      );
  }

  async assertAccountFeatureEnabled(
    userId: string,
    key: string,
    code: string,
    message: string,
  ) {
    const { entitlements } = await this.resolveAccount(userId);
    if (this.read(entitlements, key) === true) return;
    throw new HttpException(
      { code, message, checks: { key, enabled: false } },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }

  async accountWorkspaceLimit(userId: string) {
    const { entitlements } = await this.resolveAccount(userId);
    return this.numeric(this.read(entitlements, 'workspaces.max'), 1);
  }

  private async freeFallback() {
    const plan = await this.prisma.billingPlan.findFirst({
      where: { code: 'FREE', status: BillingPlanStatus.ACTIVE },
    });
    return {
      plan,
      subscription: null,
      entitlements: (plan?.entitlements ?? {}) as EntitlementMap,
    };
  }

  private numeric(value: unknown, fallback: number) {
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
