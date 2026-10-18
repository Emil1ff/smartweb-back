import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { createHash, randomBytes, randomUUID } from 'crypto';
import * as bcrypt from 'bcryptjs';
import type { Prisma } from '@prisma/client';
import {
  buildLocalizedResponse,
  resolveLanguage,
  translateMessage,
  type LanguageCode,
  type TranslationKey,
} from '@/common/i18n/translations';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import { ForgotPasswordDto } from '@/modules/auth/dto/password/forgot-password.dto';
import { ResetPasswordDto } from '@/modules/auth/dto/password/reset-password.dto';
import { ChangePasswordDto } from '@/modules/auth/dto/password/change-password.dto';
import {
  AUTH_MAIL_DEFAULT_JOB_OPTIONS,
  AUTH_MAIL_QUEUE,
  type AuthMailJob,
} from '@/modules/auth/queues/auth-mail.types';
import { AuthOutboxService } from '@/modules/auth/services/auth-outbox.service';

const PURPOSE = 'RESET_PASSWORD';

@Injectable()
export class PasswordService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly requestContext: RequestContextService,
    @InjectQueue(AUTH_MAIL_QUEUE)
    private readonly mailQueue: Queue<AuthMailJob>,
    private readonly outbox: AuthOutboxService,
  ) {}

  async forgot(lang: string, dto: ForgotPasswordDto) {
    const language = resolveLanguage(lang);
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findFirst({
      where: {
        email,
        isActive: true,
        deletedAt: null,
        passwordHash: { not: null },
      },
      select: { id: true, email: true },
    });
    if (!user) {
      await this.audit(null, 'AUTH_PASSWORD_RESET_REQUESTED', 'IGNORED');
      return this.genericForgot(language);
    }

    const now = new Date();
    const resendSeconds = Number(
      this.configService.get<string>(
        'AUTH_PASSWORD_RESET_RESEND_SECONDS',
        '60',
      ),
    );
    const latest = await this.prisma.passwordResetToken.findFirst({
      where: { userId: user.id, purpose: PURPOSE },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    if (
      latest &&
      latest.createdAt.getTime() + resendSeconds * 1000 > now.getTime()
    ) {
      await this.audit(
        user.id,
        'AUTH_PASSWORD_RESET_REQUESTED',
        'RATE_LIMITED',
      );
      return this.genericForgot(language);
    }

    const rawToken = randomBytes(48).toString('hex');
    const expiryMinutes = Number(
      this.configService.get<string>(
        'AUTH_PASSWORD_RESET_EXPIRES_MINUTES',
        '15',
      ),
    );
    const expiresAt = new Date(now.getTime() + expiryMinutes * 60 * 1000);
    await this.prisma.$transaction(async (tx) => {
      await tx.passwordResetToken.updateMany({
        where: {
          userId: user.id,
          purpose: PURPOSE,
          usedAt: null,
          supersededAt: null,
        },
        data: { supersededAt: now },
      });
      await tx.passwordResetToken.create({
        data: {
          userId: user.id,
          purpose: PURPOSE,
          tokenHash: this.hashToken(rawToken),
          expiresAt,
          requestedIp: this.requestContext.get()?.ip,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'AUTH_PASSWORD_RESET_REQUESTED',
          resource: 'User',
          resourceId: user.id,
          ipAddress: this.requestContext.get()?.ip,
          status: 'SUCCESS',
        },
      });
      await this.outbox.record(tx, {
        type: 'iam.auth.password_reset_requested.v1',
        aggregateType: 'User',
        aggregateId: user.id,
        userId: user.id,
      });
    });

    const frontendUrl = this.configService.get<string>(
      'APP_FRONTEND_URL',
      'http://localhost:3001',
    );
    await this.mailQueue.add(
      'reset-password',
      {
        type: 'RESET_PASSWORD',
        to: user.email,
        language,
        resetUrl: `${frontendUrl.replace(/\/$/, '')}/auth/reset-password?token=${encodeURIComponent(rawToken)}&lang=${language}`,
        expiresAt: expiresAt.toISOString(),
      },
      {
        ...AUTH_MAIL_DEFAULT_JOB_OPTIONS,
        jobId: randomUUID(),
        removeOnComplete: 1000,
      },
    );
    return this.genericForgot(language);
  }

  async reset(lang: string, dto: ResetPasswordDto) {
    const language = resolveLanguage(lang);
    const now = new Date();
    const token = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: this.hashToken(dto.token) },
      include: { user: true },
    });
    if (!token || token.purpose !== PURPOSE)
      this.invalid(
        'AUTH_PASSWORD_RESET_INVALID',
        'auth.password.reset.invalid',
        language,
      );
    if (token.supersededAt)
      this.invalid(
        'AUTH_PASSWORD_RESET_SUPERSEDED',
        'auth.password.reset.superseded',
        language,
      );
    if (token.usedAt)
      this.invalid(
        'AUTH_PASSWORD_RESET_REPLAYED',
        'auth.password.reset.replayed',
        language,
      );
    if (token.expiresAt <= now)
      this.invalid(
        'AUTH_PASSWORD_RESET_EXPIRED',
        'auth.password.reset.expired',
        language,
      );

    const passwordHash = await bcrypt.hash(dto.newPassword, 12);
    const changed = await this.prisma.$transaction(async (tx) => {
      const claim = await tx.passwordResetToken.updateMany({
        where: {
          id: token.id,
          usedAt: null,
          supersededAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });
      if (claim.count !== 1) return false;
      await tx.user.update({
        where: { id: token.userId },
        data: {
          passwordHash,
          securityStamp: randomUUID(),
          tokenVersion: { increment: 1 },
        },
      });
      await this.revokeAll(tx, token.userId, now, 'PASSWORD_RESET');
      await tx.auditLog.create({
        data: {
          userId: token.userId,
          action: 'AUTH_PASSWORD_RESET_COMPLETED',
          resource: 'User',
          resourceId: token.userId,
          ipAddress: this.requestContext.get()?.ip,
          status: 'SUCCESS',
        },
      });
      await this.outbox.record(tx, {
        type: 'iam.auth.password_reset_completed.v1',
        aggregateType: 'User',
        aggregateId: token.userId,
        userId: token.userId,
      });
      return true;
    });
    if (!changed)
      this.invalid(
        'AUTH_PASSWORD_RESET_INVALID',
        'auth.password.reset.invalid',
        language,
      );
    await this.passwordChangedMail(token.user.email, language, now);
    return buildLocalizedResponse(language, {
      success: true,
      messageKey: 'auth.password.reset.success',
    });
  }

  async change(lang: string, dto: ChangePasswordDto, actor: AuthenticatedUser) {
    const language = resolveLanguage(lang);
    const user = await this.prisma.user.findUnique({ where: { id: actor.id } });
    if (
      !user?.passwordHash ||
      !(await bcrypt.compare(dto.currentPassword, user.passwordHash))
    ) {
      throw new UnauthorizedException({
        code: 'AUTH_CURRENT_PASSWORD_INVALID',
        message: translateMessage('auth.password.current.invalid', language),
      });
    }
    if (await bcrypt.compare(dto.newPassword, user.passwordHash))
      this.invalid('AUTH_PASSWORD_UNCHANGED', 'auth.password.same', language);

    const now = new Date();
    const passwordHash = await bcrypt.hash(dto.newPassword, 12);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          securityStamp: randomUUID(),
          tokenVersion: { increment: 1 },
        },
      });
      await this.revokeAll(tx, user.id, now, 'PASSWORD_CHANGED');
      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'AUTH_PASSWORD_CHANGED',
          resource: 'User',
          resourceId: user.id,
          ipAddress: this.requestContext.get()?.ip,
          status: 'SUCCESS',
        },
      });
      await this.outbox.record(tx, {
        type: 'iam.auth.password_changed.v1',
        aggregateType: 'User',
        aggregateId: user.id,
        userId: user.id,
      });
    });
    await this.passwordChangedMail(user.email, language, now);
    return buildLocalizedResponse(language, {
      success: true,
      messageKey: 'auth.password.change.success',
    });
  }

  private async revokeAll(
    tx: Prisma.TransactionClient,
    userId: string,
    now: Date,
    reason: string,
  ) {
    await tx.session.updateMany({
      where: { userId, isRevoked: false },
      data: { isRevoked: true, revokedAt: now, revokeReason: reason },
    });
    await tx.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: now, revokeReason: reason },
    });
  }

  private passwordChangedMail(to: string, language: LanguageCode, now: Date) {
    return this.mailQueue.add(
      'password-changed',
      {
        type: 'PASSWORD_CHANGED',
        to,
        language,
        changedAt: now.toISOString(),
        ipAddress: this.requestContext.get()?.ip ?? undefined,
      },
      {
        ...AUTH_MAIL_DEFAULT_JOB_OPTIONS,
        jobId: randomUUID(),
        removeOnComplete: 1000,
      },
    );
  }

  private genericForgot(language: LanguageCode) {
    return buildLocalizedResponse(language, {
      success: true,
      messageKey: 'auth.password.forgot.requested',
    });
  }

  private async audit(userId: string | null, action: string, status: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.auditLog.create({
        data: {
          userId,
          action,
          resource: 'User',
          resourceId: userId,
          ipAddress: this.requestContext.get()?.ip,
          status,
        },
      });
      await this.outbox.record(tx, {
        type: 'iam.auth.password_reset_request_ignored.v1',
        aggregateType: 'User',
        aggregateId: userId ?? 'anonymous',
        userId,
        payload: { status },
      });
    });
  }

  private invalid(
    code: string,
    key: TranslationKey,
    language: LanguageCode,
  ): never {
    throw new BadRequestException({
      code,
      message: translateMessage(key, language),
    });
  }

  private hashToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }
}
