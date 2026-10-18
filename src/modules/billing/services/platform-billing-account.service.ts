import { ConflictException, Injectable } from '@nestjs/common';
import { PlatformBillingAccountType, Prisma } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import { personalBillingAccountKey } from '@/modules/billing/platform-billing-account-key';

@Injectable()
export class PlatformBillingAccountService {
  constructor(private readonly prisma: PrismaService) {}

  async requirePersonal(
    userId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const account = await tx.platformBillingAccount.findUnique({
      where: { key: personalBillingAccountKey(userId) },
    });
    if (
      !account ||
      account.type !== PlatformBillingAccountType.PERSONAL ||
      account.ownerUserId !== userId
    )
      this.notProvisioned({ userId });
    return account;
  }

  async requireForWorkspace(
    workspaceId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const workspace = await tx.workspace.findUnique({
      where: { id: workspaceId },
      select: { billingAccount: true },
    });
    if (!workspace) this.notProvisioned({ workspaceId });
    return workspace.billingAccount;
  }

  async lock(tx: Prisma.TransactionClient, billingAccountId: string) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id"
      FROM "PlatformBillingAccount"
      WHERE "id" = ${billingAccountId}::uuid
      FOR UPDATE
    `;
    if (!rows.length) this.notProvisioned({ billingAccountId });
  }

  private notProvisioned(checks: Record<string, string>): never {
    throw new ConflictException({
      code: 'PLATFORM_BILLING_ACCOUNT_NOT_PROVISIONED',
      message:
        'The SmartWeb billing account is not provisioned for this resource.',
      checks,
    });
  }
}
