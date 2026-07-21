import { Injectable } from '@nestjs/common';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { PrismaService } from '@/database/prisma.service';
import { AuthOutboxService } from '@/modules/auth/services/auth-outbox.service';

type RefreshTokenFamily = {
  familyId: string;
  userId: string;
  sessionId: string | null;
};

@Injectable()
export class TokenRevocationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly requestContext: RequestContextService,
    private readonly outbox: AuthOutboxService,
  ) {}

  async logout(userId: string, sessionId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      await tx.refreshToken.updateMany({
        where: { sessionId, userId, revokedAt: null },
        data: { revokedAt: now, revokeReason: 'LOGOUT' },
      });
      await tx.session.updateMany({
        where: { id: sessionId, userId, isRevoked: false },
        data: { isRevoked: true, revokedAt: now, revokeReason: 'LOGOUT' },
      });
      await tx.auditLog.create({
        data: {
          userId,
          action: 'AUTH_LOGGED_OUT',
          resource: 'Session',
          resourceId: sessionId,
          ipAddress: this.requestContext.get()?.ip,
          status: 'SUCCESS',
        },
      });
      await this.outbox.record(tx, {
        type: 'iam.auth.logged_out.v1',
        aggregateType: 'Session',
        aggregateId: sessionId,
        userId,
      });
    });
  }

  async revokeCompromisedFamily(token: RefreshTokenFamily): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      await tx.refreshToken.updateMany({
        where: { familyId: token.familyId, revokedAt: null },
        data: { revokedAt: now, revokeReason: 'REUSE_DETECTED' },
      });
      if (token.sessionId) {
        await tx.session.updateMany({
          where: { id: token.sessionId, isRevoked: false },
          data: {
            isRevoked: true,
            revokedAt: now,
            revokeReason: 'REUSE_DETECTED',
          },
        });
      }
      await tx.auditLog.create({
        data: {
          userId: token.userId,
          action: 'AUTH_REFRESH_REUSE_DETECTED',
          resource: 'Session',
          resourceId: token.sessionId,
          ipAddress: this.requestContext.get()?.ip,
          status: 'FAILED',
          description: 'Refresh token reuse revoked the token family.',
        },
      });
      await this.outbox.record(tx, {
        type: 'iam.auth.refresh_reuse_detected.v1',
        aggregateType: 'Session',
        aggregateId: token.sessionId ?? token.familyId,
        userId: token.userId,
        payload: { familyId: token.familyId },
      });
    });
  }
}
