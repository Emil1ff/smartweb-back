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

  async accountWorkspaceLimit(userId: string) {
    const now = new Date();
    const paid = await this.prisma.workspaceSubscription.findMany({
      where: {
        status: {
          in: [
            WorkspaceSubscriptionStatus.ACTIVE,
            WorkspaceSubscriptionStatus.TRIALING,
          ],
        },
        OR: [{ currentPeriodEnd: null }, { currentPeriodEnd: { gt: now } }],
        plan: { code: { not: 'FREE' }, status: BillingPlanStatus.ACTIVE },
        workspace: {
          deletedAt: null,
          memberships: {
            some: {
              userId,
              role: WorkspaceMemberRole.OWNER,
              isActive: true,
            },
          },
        },
      },
      include: { plan: true },
    });
    if (paid.length) {
      return Math.max(
        ...paid.map((item) =>
          this.numeric(
            this.read(
              item.plan.entitlements as EntitlementMap,
              'workspaces.max',
            ),
            1,
          ),
        ),
      );
    }
    const free = await this.prisma.billingPlan.findFirst({
      where: { code: 'FREE', status: BillingPlanStatus.ACTIVE },
    });
    return this.numeric(
      this.read((free?.entitlements ?? {}) as EntitlementMap, 'workspaces.max'),
      1,
    );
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
