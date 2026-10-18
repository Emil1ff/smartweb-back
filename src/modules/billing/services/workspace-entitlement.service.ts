import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import {
  BillingPlanStatus,
  Prisma,
  WorkspaceInvitationStatus,
  WorkspaceSubscriptionStatus,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import { PlatformBillingAccountService } from '@/modules/billing/services/platform-billing-account.service';

type EntitlementMap = Record<string, unknown>;
type UsageLimitName = 'workspaces' | 'teamMembers' | 'storageMb';

@Injectable()
export class WorkspaceEntitlementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: PlatformBillingAccountService,
  ) {}

  async resolve(
    workspaceId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const account = await this.accounts.requireForWorkspace(workspaceId, tx);
    return this.resolveBillingAccount(account.id, account, tx);
  }

  async resolveAccount(
    userId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const account = await this.accounts.requirePersonal(userId, tx);
    return this.resolveBillingAccount(account.id, account, tx);
  }

  async resolveBillingAccount(
    billingAccountId: string,
    billingAccount?: Awaited<
      ReturnType<PlatformBillingAccountService['requirePersonal']>
    >,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const now = new Date();
    const subscription = await tx.platformAccountSubscription.findFirst({
      where: {
        billingAccountId,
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
    if (!subscription)
      return this.freeFallback(billingAccount ?? { id: billingAccountId }, tx);
    return {
      billingAccount: billingAccount ?? { id: billingAccountId },
      plan: subscription.plan,
      subscription,
      entitlements: (subscription.plan.entitlements ?? {}) as EntitlementMap,
    };
  }

  async allows(
    workspaceId: string,
    key: string,
    fallback = false,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const { entitlements } = await this.resolve(workspaceId, tx);
    const value = this.read(entitlements, key);
    return typeof value === 'boolean' ? value : fallback;
  }

  async limit(
    workspaceId: string,
    key: string,
    fallback = 0,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const { entitlements } = await this.resolve(workspaceId, tx);
    const value = this.read(entitlements, key);
    return typeof value === 'number' && Number.isFinite(value)
      ? value
      : fallback;
  }

  async scopedLimit(
    workspaceId: string,
    key: string,
    fallback = 0,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const resolved = await this.resolve(workspaceId, tx);
    const value = this.read(resolved.entitlements, key);
    return {
      billingAccountId: resolved.billingAccount.id,
      maximum:
        typeof value === 'number' && Number.isFinite(value) ? value : fallback,
    };
  }

  async assertWithinLimit(
    workspaceId: string,
    key: string,
    currentCount: number,
    code: string,
    message: string,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const maximum = await this.limit(workspaceId, key, 0, tx);
    if (currentCount >= maximum)
      throw new HttpException(
        {
          code,
          message,
          checks: {
            key,
            currentCount,
            projectedCount: currentCount + 1,
            maximum,
          },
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
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    if (await this.allows(workspaceId, key, fallback, tx)) return;
    throw new HttpException(
      {
        code,
        message,
        checks: { key, enabled: false },
      },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }

  async assertAccountWorkspaceQuota(
    userId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const account = await this.accounts.requirePersonal(userId, tx);
    return this.assertBillingAccountWorkspaceQuota(account.id, tx);
  }

  async assertBillingAccountWorkspaceQuota(
    billingAccountId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const currentCount = await tx.workspace.count({
      where: { billingAccountId, deletedAt: null },
    });
    const maximum = await this.billingAccountWorkspaceLimit(
      billingAccountId,
      tx,
    );
    if (currentCount >= maximum)
      throw new HttpException(
        {
          code: 'WORKSPACE_PLAN_LIMIT_REACHED',
          message:
            'Pulsuz planda yalnız 1 iş sahəsi yarada bilərsiniz. Əlavə iş sahəsi üçün planı yüksəldin.',
          checks: {
            key: 'workspaces.max',
            currentCount,
            projectedCount: currentCount + 1,
            maximum,
          },
        },
        HttpStatus.PAYMENT_REQUIRED,
      );
  }

  async assertAccountFeatureEnabled(
    userId: string,
    key: string,
    code: string,
    message: string,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const account = await this.accounts.requirePersonal(userId, tx);
    return this.assertBillingAccountFeatureEnabled(
      account.id,
      key,
      code,
      message,
      tx,
    );
  }

  async assertBillingAccountFeatureEnabled(
    billingAccountId: string,
    key: string,
    code: string,
    message: string,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const { entitlements } = await this.resolveBillingAccount(
      billingAccountId,
      undefined,
      tx,
    );
    if (this.read(entitlements, key) === true) return;
    throw new HttpException(
      { code, message, checks: { key, enabled: false } },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }

  async accountWorkspaceLimit(
    userId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const account = await this.accounts.requirePersonal(userId, tx);
    return this.billingAccountWorkspaceLimit(account.id, tx);
  }

  async billingAccountWorkspaceLimit(
    billingAccountId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const { entitlements } = await this.resolveBillingAccount(
      billingAccountId,
      undefined,
      tx,
    );
    return this.numeric(this.read(entitlements, 'workspaces.max'), 1);
  }

  requirePersonalAccount(
    userId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    return this.accounts.requirePersonal(userId, tx);
  }

  requireWorkspaceAccount(
    workspaceId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    return this.accounts.requireForWorkspace(workspaceId, tx);
  }

  lockBillingAccount(tx: Prisma.TransactionClient, billingAccountId: string) {
    return this.accounts.lock(tx, billingAccountId);
  }

  async assertBillingAccountPlanChange(
    tx: Prisma.TransactionClient,
    billingAccountId: string,
    targetPlan: { code: string; entitlements: unknown },
  ): Promise<void> {
    const current = await this.resolveBillingAccount(
      billingAccountId,
      undefined,
      tx,
    );
    const currentLimits = this.usageLimits(current.entitlements);
    const targetLimits = this.usageLimits(this.record(targetPlan.entitlements));
    const reducedKeys = (
      ['workspaces', 'teamMembers', 'storageMb'] as const
    ).filter((key) => targetLimits[key] < currentLimits[key]);
    if (!reducedKeys.length) return;

    const now = new Date();
    const [workspaces, storage] = await Promise.all([
      tx.workspace.findMany({
        where: { billingAccountId, deletedAt: null },
        select: {
          id: true,
          _count: {
            select: {
              memberships: { where: { isActive: true } },
              invitations: {
                where: {
                  status: WorkspaceInvitationStatus.PENDING,
                  expiresAt: { gt: now },
                },
              },
            },
          },
        },
      }),
      tx.fileAsset.aggregate({
        where: {
          deletedAt: null,
          workspace: { billingAccountId },
        },
        _sum: { sizeBytes: true },
      }),
    ]);
    const teamUsage = workspaces.map((workspace) => ({
      workspaceId: workspace.id,
      activeMembers: workspace._count.memberships,
      validPendingInvitations: workspace._count.invitations,
      reservedSeats:
        workspace._count.memberships + workspace._count.invitations,
    }));
    const usedStorageBytes = storage._sum.sizeBytes ?? 0n;
    const maximumStorageBytes = BigInt(targetLimits.storageMb) * 1024n * 1024n;
    const violations: Array<Record<string, unknown>> = [];
    if (
      reducedKeys.includes('workspaces') &&
      workspaces.length > targetLimits.workspaces
    )
      violations.push({
        key: 'workspaces.max',
        currentCount: workspaces.length,
        maximum: targetLimits.workspaces,
      });
    if (reducedKeys.includes('teamMembers'))
      for (const usage of teamUsage)
        if (usage.reservedSeats > targetLimits.teamMembers)
          violations.push({
            key: 'team_members.max',
            workspaceId: usage.workspaceId,
            currentCount: usage.reservedSeats,
            activeMembers: usage.activeMembers,
            validPendingInvitations: usage.validPendingInvitations,
            maximum: targetLimits.teamMembers,
          });
    if (
      reducedKeys.includes('storageMb') &&
      usedStorageBytes > maximumStorageBytes
    )
      violations.push({
        key: 'storage_mb.max',
        currentBytes: usedStorageBytes.toString(),
        maximumBytes: maximumStorageBytes.toString(),
        maximumMb: targetLimits.storageMb,
      });
    if (!violations.length) return;

    throw new ConflictException({
      code: 'BILLING_PLAN_DOWNGRADE_USAGE_CONFLICT',
      message:
        'The selected plan cannot accommodate current billing-account usage.',
      checks: {
        billingAccountId,
        currentPlanCode: current.plan?.code ?? null,
        targetPlanCode: targetPlan.code,
        reducedKeys: reducedKeys.map((key) => this.limitKey(key)),
        currentLimits,
        targetLimits,
        usage: {
          activeWorkspaces: workspaces.length,
          teamByWorkspace: teamUsage,
          storageBytes: usedStorageBytes.toString(),
        },
        violations,
      },
    });
  }

  private async freeFallback(
    billingAccount: { id: string },
    tx: Prisma.TransactionClient,
  ) {
    const plan = await tx.billingPlan.findFirst({
      where: { code: 'FREE', status: BillingPlanStatus.ACTIVE },
    });
    return {
      billingAccount,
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

  private usageLimits(entitlements: EntitlementMap) {
    return {
      workspaces: this.quota(this.read(entitlements, 'workspaces.max'), 1),
      teamMembers: this.quota(this.read(entitlements, 'team_members.max'), 0),
      storageMb: this.quota(this.read(entitlements, 'storage_mb.max'), 0),
    };
  }

  private quota(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value)
      ? Math.max(0, Math.floor(value))
      : fallback;
  }

  private record(value: unknown): EntitlementMap {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as EntitlementMap)
      : {};
  }

  private limitKey(key: UsageLimitName) {
    if (key === 'workspaces') return 'workspaces.max';
    if (key === 'teamMembers') return 'team_members.max';
    return 'storage_mb.max';
  }

  private read(source: EntitlementMap, path: string): unknown {
    return path.split('.').reduce<unknown>((value, segment) => {
      if (!value || typeof value !== 'object' || Array.isArray(value))
        return undefined;
      return (value as EntitlementMap)[segment];
    }, source);
  }
}
