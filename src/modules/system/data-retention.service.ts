import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApplicationInvitationStatus,
  FileAssetStatus,
  Prisma,
  WorkspaceInvitationStatus,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';

type CleanupCounts = Record<string, number>;

@Injectable()
export class DataRetentionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DataRetentionService.name);
  private readonly intervalMs: number;
  private readonly authDays: number;
  private readonly invitationDays: number;
  private readonly previewDays: number;
  private readonly outboxDays: number;
  private readonly auditDays: number;
  private readonly loginHistoryDays: number;
  private readonly deletedFileDays: number;
  private readonly emailDeliveryDays: number;
  private readonly emailEventDays: number;
  private startupTimer?: NodeJS.Timeout;
  private timer?: NodeJS.Timeout;
  private inFlight?: Promise<CleanupCounts>;
  private running = false;
  private destroyed = false;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.intervalMs = Number(
      config.get<string>('RETENTION_INTERVAL_MS', '3600000'),
    );
    this.authDays = Number(config.get<string>('RETENTION_AUTH_DAYS', '30'));
    this.invitationDays = Number(
      config.get<string>('RETENTION_INVITATION_DAYS', '30'),
    );
    this.previewDays = Number(
      config.get<string>('RETENTION_PREVIEW_DAYS', '7'),
    );
    this.outboxDays = Number(config.get<string>('RETENTION_OUTBOX_DAYS', '30'));
    this.auditDays = Number(config.get<string>('RETENTION_AUDIT_DAYS', '365'));
    this.loginHistoryDays = Number(
      config.get<string>('RETENTION_LOGIN_HISTORY_DAYS', '180'),
    );
    this.deletedFileDays = Number(
      config.get<string>('RETENTION_DELETED_FILE_DAYS', '7'),
    );
    this.emailDeliveryDays = Number(
      config.get<string>('RETENTION_EMAIL_DELIVERY_DAYS', '90'),
    );
    this.emailEventDays = Number(
      config.get<string>('RETENTION_EMAIL_EVENT_DAYS', '180'),
    );
  }

  onModuleInit(): void {
    this.destroyed = false;
    this.startupTimer = setTimeout(() => {
      this.startupTimer = undefined;
      void this.runSafely();
    }, 10_000);
    this.startupTimer.unref();
    this.timer = setInterval(() => void this.runSafely(), this.intervalMs);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    this.destroyed = true;
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = undefined;
    }
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    await this.inFlight?.catch(() => undefined);
  }

  async runNow(): Promise<CleanupCounts> {
    if (this.running || this.destroyed) return {};
    this.running = true;
    const cleanup = this.executeCleanup();
    this.inFlight = cleanup;
    try {
      return await cleanup;
    } finally {
      if (this.inFlight === cleanup) this.inFlight = undefined;
      this.running = false;
    }
  }

  private async executeCleanup(): Promise<CleanupCounts> {
    const counts = await this.prisma.$transaction((tx) => this.cleanup(tx), {
      timeout: 30_000,
    });
    const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
    if (total) this.logger.log(`Retention cleanup removed ${total} records.`);
    return counts;
  }

  private async runSafely(): Promise<void> {
    try {
      await this.runNow();
    } catch (error) {
      this.logger.error(
        `Retention cleanup failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }
  }

  private async cleanup(tx: Prisma.TransactionClient): Promise<CleanupCounts> {
    const [lock] = await tx.$queryRaw<{ acquired: boolean }[]>`
      SELECT pg_try_advisory_xact_lock(731927401) AS acquired
    `;
    if (!lock?.acquired) return {};

    const now = new Date();
    const cutoff = (days: number) =>
      new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
    const authCutoff = cutoff(this.authDays);
    const invitationCutoff = cutoff(this.invitationDays);

    const results = await Promise.all([
      tx.emailVerificationToken.deleteMany({
        where: {
          createdAt: { lt: authCutoff },
          OR: [
            { usedAt: { not: null } },
            { supersededAt: { not: null } },
            { expiresAt: { lt: authCutoff } },
          ],
        },
      }),
      tx.passwordResetToken.deleteMany({
        where: {
          createdAt: { lt: authCutoff },
          OR: [
            { usedAt: { not: null } },
            { supersededAt: { not: null } },
            { expiresAt: { lt: authCutoff } },
          ],
        },
      }),
      tx.refreshToken.deleteMany({
        where: {
          createdAt: { lt: authCutoff },
          OR: [
            { usedAt: { not: null } },
            { revokedAt: { not: null } },
            { expiresAt: { lt: authCutoff } },
          ],
        },
      }),
      tx.session.deleteMany({
        where: {
          OR: [
            { expiresAt: { lt: authCutoff } },
            { revokedAt: { lt: authCutoff } },
          ],
        },
      }),
      tx.blacklistedToken.deleteMany({ where: { expiresAt: { lt: now } } }),
      tx.previewToken.deleteMany({
        where: { expiresAt: { lt: cutoff(this.previewDays) } },
      }),
      tx.workspaceInvitation.deleteMany({
        where: {
          OR: [
            { expiresAt: { lt: invitationCutoff } },
            {
              createdAt: { lt: invitationCutoff },
              status: {
                in: [
                  WorkspaceInvitationStatus.ACCEPTED,
                  WorkspaceInvitationStatus.REVOKED,
                ],
              },
            },
          ],
        },
      }),
      tx.applicationInvitation.deleteMany({
        where: {
          OR: [
            { expiresAt: { lt: invitationCutoff } },
            {
              createdAt: { lt: invitationCutoff },
              status: {
                in: [
                  ApplicationInvitationStatus.ACCEPTED,
                  ApplicationInvitationStatus.REVOKED,
                ],
              },
            },
          ],
        },
      }),
      tx.outboxEvent.deleteMany({
        where: {
          OR: [
            { publishedAt: { lt: cutoff(this.outboxDays) } },
            { deadLetteredAt: { lt: cutoff(this.outboxDays) } },
          ],
        },
      }),
      tx.loginHistory.deleteMany({
        where: { createdAt: { lt: cutoff(this.loginHistoryDays) } },
      }),
      tx.auditLog.deleteMany({
        where: { createdAt: { lt: cutoff(this.auditDays) } },
      }),
      tx.fileAsset.deleteMany({
        where: {
          status: FileAssetStatus.DELETED,
          deletedAt: { lt: cutoff(this.deletedFileDays) },
          references: { none: {} },
        },
      }),
      tx.emailDeliveryEvent.deleteMany({
        where: { receivedAt: { lt: cutoff(this.emailEventDays) } },
      }),
      tx.emailDelivery.deleteMany({
        where: { updatedAt: { lt: cutoff(this.emailDeliveryDays) } },
      }),
    ]);

    const names = [
      'emailVerificationTokens',
      'passwordResetTokens',
      'refreshTokens',
      'sessions',
      'blacklistedTokens',
      'previewTokens',
      'workspaceInvitations',
      'applicationInvitations',
      'outboxEvents',
      'loginHistory',
      'auditLogs',
      'deletedFileAssets',
      'emailDeliveryEvents',
      'emailDeliveries',
    ];
    return Object.fromEntries(
      names.map((name, index) => [name, results[index].count]),
    );
  }
}
