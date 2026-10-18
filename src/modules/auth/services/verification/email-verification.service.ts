import { BadRequestException, Injectable } from '@nestjs/common';
import {
  ApplicationAccessMode,
  ApplicationMembershipStatus,
  ApplicationPanelMode,
  ApplicationRegistrationMode,
  ApplicationStatus,
  Prisma,
} from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { createHash, randomBytes, randomUUID } from 'crypto';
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
  AUTH_MAIL_DEFAULT_JOB_OPTIONS,
  AUTH_MAIL_QUEUE,
  type VerifyEmailJob,
} from '@/modules/auth/queues/auth-mail.types';
import { AuthOutboxService } from '@/modules/auth/services/auth-outbox.service';

const PURPOSE = 'VERIFY_EMAIL';

type PendingRegistration = {
  id: string;
  applicationId: string;
  workspaceId: string;
  accessMode: ApplicationAccessMode;
  panelMode: ApplicationPanelMode;
  registrationMode: ApplicationRegistrationMode;
  registrationRoleId: string | null;
  applicationStatus: ApplicationStatus;
  publishedVersion: number;
  applicationDeletedAt: Date | null;
  workspaceDeletedAt: Date | null;
};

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
        ...AUTH_MAIL_DEFAULT_JOB_OPTIONS,
        jobId: randomUUID(),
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
        },
        orderBy: [{ applicationId: 'asc' }, { id: 'asc' }],
      });
      if (pendingMemberships.length) {
        for (const pending of pendingMemberships) {
          const membership = await this.lockPendingRegistration(
            tx,
            token.userId,
            pending.id,
          );
          if (!membership) continue;
          const invalidReason = await this.registrationInvalidReason(
            tx,
            membership,
          );
          if (invalidReason) {
            await this.invalidatePendingRegistration(
              tx,
              membership,
              token.userId,
              invalidReason,
            );
            continue;
          }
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
              workspaceId: membership.workspaceId,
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
                workspaceId: membership.workspaceId,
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

  private async lockPendingRegistration(
    tx: Prisma.TransactionClient,
    userId: string,
    membershipId: string,
  ): Promise<PendingRegistration | null> {
    const rows = await tx.$queryRaw<PendingRegistration[]>`
      SELECT membership."id", membership."applicationId",
             application."workspaceId", application."accessMode",
             application."panelMode", application."registrationMode",
             application."registrationRoleId",
             application."status" AS "applicationStatus",
             application."publishedVersion",
             application."deletedAt" AS "applicationDeletedAt",
             workspace."deletedAt" AS "workspaceDeletedAt"
      FROM "ApplicationMembership" membership
      INNER JOIN "Application" application
        ON application."id" = membership."applicationId"
      INNER JOIN "Workspace" workspace
        ON workspace."id" = application."workspaceId"
      WHERE membership."id" = ${membershipId}::uuid
        AND membership."userId" = ${userId}::uuid
        AND membership."status" = 'PENDING_VERIFICATION'::"ApplicationMembershipStatus"
        AND membership."deletedAt" IS NULL
      FOR UPDATE OF membership
      FOR SHARE OF application, workspace
    `;
    return rows[0] ?? null;
  }

  private async registrationInvalidReason(
    tx: Prisma.TransactionClient,
    membership: PendingRegistration,
  ): Promise<string | null> {
    if (membership.workspaceDeletedAt) return 'PARENT_WORKSPACE_DELETED';
    if (membership.applicationDeletedAt) return 'APPLICATION_DELETED';
    if (membership.applicationStatus !== ApplicationStatus.ACTIVE)
      return 'APPLICATION_INACTIVE';
    if (membership.registrationMode !== ApplicationRegistrationMode.PUBLIC)
      return 'REGISTRATION_CLOSED';
    if (membership.publishedVersion < 1) return 'PUBLICATION_MISSING';

    const published = await tx.publishedVersion.findUnique({
      where: {
        applicationId_version: {
          applicationId: membership.applicationId,
          version: membership.publishedVersion,
        },
      },
      select: { snapshot: true },
    });
    if (!published) return 'PUBLICATION_MISSING';
    if (membership.accessMode !== ApplicationAccessMode.RBAC) return null;

    const assignments = await tx.applicationRoleAssignment.findMany({
      where: {
        membershipId: membership.id,
        role: { applicationId: membership.applicationId },
      },
      select: {
        role: {
          select: {
            id: true,
            isActive: true,
            isOwner: true,
            isDefault: true,
            deletedAt: true,
            panels: {
              where: {
                panel: {
                  applicationId: membership.applicationId,
                  isActive: true,
                },
              },
              select: { panelId: true },
              take: 2,
            },
          },
        },
      },
    });
    const activeRoles = assignments
      .map(({ role }) => role)
      .filter(({ isActive, deletedAt }) => isActive && !deletedAt);
    if (!activeRoles.some(({ isDefault, isOwner }) => isDefault && !isOwner))
      return 'REGISTRATION_ROLE_INELIGIBLE';
    if (membership.panelMode !== ApplicationPanelMode.MULTIPLE) return null;

    const audienceRole = activeRoles.find(
      ({ id, isDefault, isOwner }) =>
        id === membership.registrationRoleId && !isDefault && !isOwner,
    );
    if (!audienceRole || audienceRole.panels.length !== 1)
      return 'REGISTRATION_ROLE_INELIGIBLE';

    const snapshot = this.record(published.snapshot);
    const panels = Array.isArray(snapshot.panels)
      ? snapshot.panels.map((panel) => this.record(panel))
      : [];
    const assignedRoleIds = new Set(activeRoles.map(({ id }) => id));
    const publishedPanelIds = [
      ...new Set(
        panels.flatMap((panel) => {
          if (
            typeof panel.id !== 'string' ||
            panel.isActive !== true ||
            !Array.isArray(panel.audienceRoles) ||
            !panel.audienceRoles.some((binding) =>
              assignedRoleIds.has(String(this.record(binding).roleId)),
            )
          )
            return [];
          return [panel.id];
        }),
      ),
    ];
    return publishedPanelIds.length === 1 &&
      publishedPanelIds[0] === audienceRole.panels[0].panelId
      ? null
      : 'REGISTRATION_ROLE_INELIGIBLE';
  }

  private async invalidatePendingRegistration(
    tx: Prisma.TransactionClient,
    membership: PendingRegistration,
    userId: string,
    reason: string,
  ): Promise<void> {
    const invalidated = await tx.applicationMembership.updateMany({
      where: {
        id: membership.id,
        status: ApplicationMembershipStatus.PENDING_VERIFICATION,
        deletedAt: null,
      },
      data: {
        status: ApplicationMembershipStatus.SUSPENDED,
        version: { increment: 1 },
      },
    });
    if (!invalidated.count) return;
    await tx.auditLog.create({
      data: {
        userId,
        workspaceId: membership.workspaceId,
        action: 'APPLICATION_SELF_REGISTRATION_INVALIDATED',
        resource: 'ApplicationMembership',
        resourceId: membership.id,
        newValue: {
          applicationId: membership.applicationId,
          userId,
          status: ApplicationMembershipStatus.SUSPENDED,
          reason,
        },
        ipAddress: this.requestContext.get()?.ip,
        status: 'SUCCESS',
      },
    });
    await tx.outboxEvent.create({
      data: {
        eventType: 'application.self_registration.invalidated.v1',
        aggregateType: 'ApplicationMembership',
        aggregateId: membership.id,
        payload: {
          eventVersion: 1,
          applicationId: membership.applicationId,
          workspaceId: membership.workspaceId,
          userId,
          status: ApplicationMembershipStatus.SUSPENDED,
          reason,
        },
      },
    });
  }

  private record(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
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
