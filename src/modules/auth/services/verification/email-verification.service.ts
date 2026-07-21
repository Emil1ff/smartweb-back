import { BadRequestException, Injectable } from '@nestjs/common';
import { ApplicationMembershipStatus } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { createHash, randomBytes } from 'crypto';
import {
  buildLocalizedResponse,
  resolveLanguage,
  translateMessage,
  type LanguageCode,
  type TranslationKey,
} from '@/common/i18n/translations';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { PrismaService } from '@/database/prisma.service';
import { ConfirmEmailVerificationDto } from '@/modules/auth/dto/verification/confirm-email-verification.dto';
import { RequestEmailVerificationDto } from '@/modules/auth/dto/verification/request-email-verification.dto';
import {
  AUTH_MAIL_QUEUE,
  type VerifyEmailJob,
} from '@/modules/auth/queues/auth-mail.types';
import { AuthOutboxService } from '@/modules/auth/services/auth-outbox.service';

const PURPOSE = 'VERIFY_EMAIL';

@Injectable()
export class EmailVerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly requestContext: RequestContextService,
    @InjectQueue(AUTH_MAIL_QUEUE)
    private readonly mailQueue: Queue<VerifyEmailJob>,
    private readonly outbox: AuthOutboxService,
  ) {}

  async request(lang: string, dto: RequestEmailVerificationDto) {
    const language = resolveLanguage(lang);
    const email = dto.email.trim().toLowerCase();
    const now = new Date();
    const resendSeconds = this.configService.get<number>(
      'AUTH_EMAIL_VERIFICATION_RESEND_SECONDS',
      60,
    );
    const expiresMinutes = this.configService.get<number>(
      'AUTH_EMAIL_VERIFICATION_EXPIRES_MINUTES',
      15,
    );

    const user = await this.prisma.user.findFirst({
      where: { email, deletedAt: null, isActive: true },
      select: { id: true, email: true, emailVerified: true },
    });

    if (!user || user.emailVerified) {
      await this.writeRequestAudit(user?.id ?? null, 'IGNORED');
      return this.genericRequestResponse(language);
    }

    const latest = await this.prisma.emailVerificationToken.findFirst({
      where: { userId: user.id, purpose: PURPOSE },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    if (
      latest &&
      latest.createdAt.getTime() + resendSeconds * 1000 > now.getTime()
    ) {
      await this.writeRequestAudit(user.id, 'RATE_LIMITED');
      return this.genericRequestResponse(language);
    }

    const rawToken = randomBytes(48).toString('hex');
    const expiresAt = new Date(now.getTime() + expiresMinutes * 60 * 1000);
    await this.prisma.$transaction(async (tx) => {
      await tx.emailVerificationToken.updateMany({
        where: {
          userId: user.id,
          purpose: PURPOSE,
          usedAt: null,
          supersededAt: null,
        },
        data: { supersededAt: now },
      });
      await tx.emailVerificationToken.create({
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
          action: 'AUTH_EMAIL_VERIFICATION_REQUESTED',
          resource: 'User',
          resourceId: user.id,
          ipAddress: this.requestContext.get()?.ip,
          status: 'SUCCESS',
        },
      });
      await this.outbox.record(tx, {
        type: 'iam.auth.email_verification_requested.v1',
        aggregateType: 'User',
        aggregateId: user.id,
        userId: user.id,
      });
    });

    const frontendUrl = this.configService.get<string>(
      'APP_FRONTEND_URL',
      'http://localhost:3001',
    );
    const verificationUrl = `${frontendUrl.replace(/\/$/, '')}/auth/verify-email?token=${encodeURIComponent(rawToken)}&lang=${language}`;
    await this.mailQueue.add(
      'verify-email',
      {
        type: 'VERIFY_EMAIL',
        to: user.email,
        language,
        verificationUrl,
        expiresAt: expiresAt.toISOString(),
      },
      {
        attempts: 5,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: 1000,
      },
    );

    return this.genericRequestResponse(language);
  }

  async confirm(lang: string, dto: ConfirmEmailVerificationDto) {
    const language = resolveLanguage(lang);
    const now = new Date();
    const token = await this.prisma.emailVerificationToken.findUnique({
      where: { tokenHash: this.hashToken(dto.token) },
      include: { user: true },
    });

    if (!token || token.purpose !== PURPOSE)
      this.invalid(
        'AUTH_EMAIL_VERIFICATION_INVALID',
        'auth.verify.invalid',
        language,
      );
    if (token.supersededAt)
      this.invalid(
        'AUTH_EMAIL_VERIFICATION_SUPERSEDED',
        'auth.verify.superseded',
        language,
      );
    if (token.usedAt)
      this.invalid(
        'AUTH_EMAIL_VERIFICATION_REPLAYED',
        'auth.verify.replayed',
        language,
      );
    if (token.expiresAt <= now)
      this.invalid(
        'AUTH_EMAIL_VERIFICATION_EXPIRED',
        'auth.verify.expired',
        language,
      );

    const result = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.emailVerificationToken.updateMany({
        where: {
          id: token.id,
          usedAt: null,
          supersededAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });
      if (claimed.count !== 1) return false;

      await tx.user.update({
        where: { id: token.userId },
        data: { emailVerified: true },
      });
      const pendingMemberships = await tx.applicationMembership.findMany({
        where: {
          userId: token.userId,
          status: ApplicationMembershipStatus.PENDING_VERIFICATION,
          deletedAt: null,
        },
        select: {
          id: true,
          applicationId: true,
          application: { select: { workspaceId: true } },
        },
      });
      if (pendingMemberships.length) {
        for (const membership of pendingMemberships) {
          const activated = await tx.applicationMembership.updateMany({
            where: {
              id: membership.id,
              status: ApplicationMembershipStatus.PENDING_VERIFICATION,
              deletedAt: null,
            },
            data: {
              status: ApplicationMembershipStatus.ACTIVE,
              joinedAt: now,
              version: { increment: 1 },
            },
          });
          if (!activated.count) continue;
          await tx.auditLog.create({
            data: {
              userId: token.userId,
              workspaceId: membership.application.workspaceId,
              action: 'APPLICATION_SELF_REGISTRATION_COMPLETED',
              resource: 'ApplicationMembership',
              resourceId: membership.id,
              newValue: {
                applicationId: membership.applicationId,
                userId: token.userId,
                status: ApplicationMembershipStatus.ACTIVE,
              },
              ipAddress: this.requestContext.get()?.ip,
              status: 'SUCCESS',
            },
          });
          await tx.outboxEvent.create({
            data: {
              eventType: 'application.self_registration.completed.v1',
              aggregateType: 'ApplicationMembership',
              aggregateId: membership.id,
              payload: {
                eventVersion: 1,
                applicationId: membership.applicationId,
                workspaceId: membership.application.workspaceId,
                userId: token.userId,
                status: ApplicationMembershipStatus.ACTIVE,
              },
            },
          });
        }
      }
      await tx.auditLog.create({
        data: {
          userId: token.userId,
          action: 'AUTH_EMAIL_VERIFIED',
          resource: 'User',
          resourceId: token.userId,
          ipAddress: this.requestContext.get()?.ip,
          status: 'SUCCESS',
        },
      });
      await this.outbox.record(tx, {
        type: 'iam.auth.email_verified.v1',
        aggregateType: 'User',
        aggregateId: token.userId,
        userId: token.userId,
      });
      return true;
    });

    if (!result)
      this.invalid(
        'AUTH_EMAIL_VERIFICATION_INVALID',
        'auth.verify.invalid',
        language,
      );

    return buildLocalizedResponse(language, {
      success: true,
      messageKey: 'auth.verify.success',
      data: { emailVerified: true },
    });
  }

  private genericRequestResponse(language: LanguageCode) {
    return buildLocalizedResponse(language, {
      success: true,
      messageKey: 'auth.verify.requested',
    });
  }

  private async writeRequestAudit(userId: string | null, status: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.auditLog.create({
        data: {
          userId,
          action: 'AUTH_EMAIL_VERIFICATION_REQUESTED',
          resource: 'User',
          resourceId: userId,
          ipAddress: this.requestContext.get()?.ip,
          status,
        },
      });
      await this.outbox.record(tx, {
        type: 'iam.auth.email_verification_request_ignored.v1',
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

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
