import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '@/database/prisma.service';

@Injectable()
export class AuthCleanupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AuthCleanupService.name);
  private timer?: NodeJS.Timeout;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.cleanup(), 60 * 60 * 1000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async cleanup(): Promise<void> {
    const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    try {
      const [emailTokens, resetTokens, refreshTokens, sessions] =
        await this.prisma.$transaction([
          this.prisma.emailVerificationToken.deleteMany({
            where: {
              createdAt: { lt: cutoff },
              OR: [
                { usedAt: { not: null } },
                { supersededAt: { not: null } },
                { expiresAt: { lt: cutoff } },
              ],
            },
          }),
          this.prisma.passwordResetToken.deleteMany({
            where: {
              createdAt: { lt: cutoff },
              OR: [
                { usedAt: { not: null } },
                { supersededAt: { not: null } },
                { expiresAt: { lt: cutoff } },
              ],
            },
          }),
          this.prisma.refreshToken.deleteMany({
            where: {
              createdAt: { lt: cutoff },
              OR: [
                { usedAt: { not: null } },
                { revokedAt: { not: null } },
                { expiresAt: { lt: cutoff } },
              ],
            },
          }),
          this.prisma.session.deleteMany({
            where: {
              OR: [
                { expiresAt: { lt: cutoff } },
                { revokedAt: { lt: cutoff } },
              ],
            },
          }),
        ]);
      const count =
        emailTokens.count +
        resetTokens.count +
        refreshTokens.count +
        sessions.count;
      if (count > 0) this.logger.log(`Removed ${count} expired auth records.`);
    } catch (error) {
      this.logger.error('Auth cleanup failed.', error);
    }
  }
}
