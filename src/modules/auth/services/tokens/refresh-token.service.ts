import { Injectable, UnauthorizedException } from '@nestjs/common';
import {
  buildLocalizedResponse,
  type LanguageCode,
} from '@/common/i18n/translations';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { PrismaService } from '@/database/prisma.service';
import { AuthOutboxService } from '@/modules/auth/services/auth-outbox.service';
import {
  type IssuedAuthTokens,
  TokenService,
} from '@/modules/auth/services/tokens/token.service';
import { TokenRevocationService } from '@/modules/auth/services/tokens/token-revocation.service';
import { hashAuthToken } from '@/modules/auth/utils/auth-hash.util';

@Injectable()
export class RefreshTokenService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly revocations: TokenRevocationService,
    private readonly requestContext: RequestContextService,
    private readonly outbox: AuthOutboxService,
  ) {}

  async rotate(
    language: LanguageCode,
    refreshToken: string,
  ): Promise<IssuedAuthTokens> {
    const existingToken = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashAuthToken(refreshToken) },
      include: { session: true, user: true },
    });

    if (!existingToken || existingToken.expiresAt <= new Date()) {
      this.invalid(language);
    }
    if (existingToken.usedAt || existingToken.revokedAt) {
      await this.revocations.revokeCompromisedFamily(existingToken);
      this.reused(language);
    }
    if (!existingToken.session || existingToken.session.isRevoked) {
      this.invalid(language);
    }

    const sessionId = existingToken.session.id;
    const result = await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const claimed = await tx.refreshToken.updateMany({
        where: { id: existingToken.id, usedAt: null, revokedAt: null },
        data: { usedAt: now, revokedAt: now, revokeReason: 'ROTATED' },
      });
      if (claimed.count !== 1) return null;

      const issued = await this.tokens.issue(tx, existingToken.user, language, {
        existingSessionId: sessionId,
        familyId: existingToken.familyId,
        parentTokenId: existingToken.id,
      });
      const replacement = await tx.refreshToken.findUniqueOrThrow({
        where: { tokenHash: hashAuthToken(issued.tokens.refreshToken) },
        select: { id: true },
      });
      await tx.refreshToken.update({
        where: { id: existingToken.id },
        data: { replacedByTokenId: replacement.id },
      });
      await tx.auditLog.create({
        data: {
          userId: existingToken.userId,
          action: 'AUTH_TOKEN_REFRESHED',
          resource: 'Session',
          resourceId: sessionId,
          ipAddress: this.requestContext.get()?.ip,
          status: 'SUCCESS',
        },
      });
      await this.outbox.record(tx, {
        type: 'iam.auth.token_refreshed.v1',
        aggregateType: 'Session',
        aggregateId: sessionId,
        userId: existingToken.userId,
      });
      return issued;
    });

    if (!result) {
      await this.revocations.revokeCompromisedFamily(existingToken);
      this.reused(language);
    }
    return result;
  }

  private invalid(language: LanguageCode): never {
    throw new UnauthorizedException({
      code: 'AUTH_TOKEN_INVALID',
      message: buildLocalizedResponse(language, {
        success: false,
        messageKey: 'auth.refresh.invalid',
      }).message,
    });
  }

  private reused(language: LanguageCode): never {
    throw new UnauthorizedException({
      code: 'AUTH_REFRESH_REUSED',
      message: buildLocalizedResponse(language, {
        success: false,
        messageKey: 'auth.refresh.reused',
      }).message,
    });
  }
}
