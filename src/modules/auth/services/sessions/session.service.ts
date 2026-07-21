import { Injectable, NotFoundException } from '@nestjs/common';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { PrismaService } from '@/database/prisma.service';
import { AuthOutboxService } from '@/modules/auth/services/auth-outbox.service';

@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly requestContext: RequestContextService,
    private readonly outbox: AuthOutboxService,
  ) {}

  async list(lang: string, user: AuthenticatedUser) {
    const language = resolveLanguage(lang);
    const sessions = await this.prisma.session.findMany({
      where: {
        userId: user.id,
        isRevoked: false,
        expiresAt: { gt: new Date() },
      },
      include: { device: true },
      orderBy: [{ lastActivity: 'desc' }, { createdAt: 'desc' }],
    });

    return buildLocalizedResponse(language, {
      success: true,
      messageKey: 'auth.sessions.list.success',
      data: {
        sessions: sessions.map((session) => ({
          id: session.id,
          device: session.device
            ? {
                id: session.device.id,
                model: session.device.model,
                vendor: session.device.vendor,
                platform: session.device.platform,
              }
            : null,
          ipAddress: session.ipAddress,
          country: session.country,
          city: session.city,
          browser: session.browser,
          browserVersion: session.browserVersion,
          os: session.os,
          platform: session.platform,
          deviceType: session.deviceType,
          createdAt: session.createdAt,
          lastActivity: session.lastActivity,
          expiresAt: session.expiresAt,
          isCurrent: session.id === user.sessionId,
        })),
      },
    });
  }

  async revoke(lang: string, sessionId: string, user: AuthenticatedUser) {
    const language = resolveLanguage(lang);
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      const result = await tx.session.updateMany({
        where: { id: sessionId, userId: user.id, isRevoked: false },
        data: {
          isRevoked: true,
          revokedAt: now,
          revokeReason: 'USER_REVOKED',
        },
      });
      if (result.count === 0) {
        throw new NotFoundException({
          code: 'SESSION_NOT_FOUND',
          message: 'Session was not found.',
        });
      }

      await tx.refreshToken.updateMany({
        where: { sessionId, userId: user.id, revokedAt: null },
        data: { revokedAt: now, revokeReason: 'USER_REVOKED' },
      });
      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'SESSION_REVOKED',
          resource: 'Session',
          resourceId: sessionId,
          ipAddress: this.requestContext.get()?.ip,
          status: 'SUCCESS',
        },
      });
      await this.outbox.record(tx, {
        type: 'iam.auth.session_revoked.v1',
        aggregateType: 'Session',
        aggregateId: sessionId,
        userId: user.id,
      });
    });

    return buildLocalizedResponse(language, {
      success: true,
      messageKey: 'auth.session.revoked',
      data: { sessionId },
    });
  }

  async logoutAll(lang: string, user: AuthenticatedUser) {
    const language = resolveLanguage(lang);
    const now = new Date();

    const result = await this.prisma.$transaction(async (tx) => {
      const updatedUser = await tx.user.update({
        where: { id: user.id },
        data: { tokenVersion: { increment: 1 } },
        select: { tokenVersion: true },
      });
      const sessions = await tx.session.updateMany({
        where: { userId: user.id, isRevoked: false },
        data: {
          isRevoked: true,
          revokedAt: now,
          revokeReason: 'LOGOUT_ALL',
        },
      });
      await tx.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: now, revokeReason: 'LOGOUT_ALL' },
      });
      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'AUTH_LOGGED_OUT_ALL',
          resource: 'User',
          resourceId: user.id,
          ipAddress: this.requestContext.get()?.ip,
          status: 'SUCCESS',
        },
      });
      await this.outbox.record(tx, {
        type: 'iam.auth.logout_all.v1',
        aggregateType: 'User',
        aggregateId: user.id,
        userId: user.id,
        payload: { revokedSessions: sessions.count },
      });
      return {
        revokedSessions: sessions.count,
        tokenVersion: updatedUser.tokenVersion,
      };
    });

    return buildLocalizedResponse(language, {
      success: true,
      messageKey: 'auth.logout_all.success',
      data: result,
    });
  }
}
