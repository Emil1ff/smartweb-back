import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, JwtSignOptions } from '@nestjs/jwt';
import { Prisma, User } from '@prisma/client';
import { randomBytes, randomUUID } from 'crypto';
import type { LanguageCode } from '@/common/i18n/translations';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import type { DeviceInfoDto } from '@/modules/auth/dto/credentials/device-info.dto';
import type { TokenPair } from '@/modules/auth/types/token-pair.type';
import { hashAuthToken } from '@/modules/auth/utils/auth-hash.util';

export type IssueTokenOptions = {
  existingSessionId?: string;
  deviceInfo?: DeviceInfoDto;
  familyId?: string;
  parentTokenId?: string;
};

export type IssuedAuthTokens = { user: User; tokens: TokenPair };

@Injectable()
export class TokenService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly requestContext: RequestContextService,
  ) {}

  async issue(
    tx: Prisma.TransactionClient,
    user: User,
    language: LanguageCode,
    options: IssueTokenOptions = {},
  ): Promise<IssuedAuthTokens> {
    const accessExpiresIn = this.configService.get<string>(
      'jwt.accessExpiresIn',
      '15m',
    ) as JwtSignOptions['expiresIn'];
    const refreshToken = randomBytes(48).toString('hex');
    const refreshExpiresIn = this.configService.get<string>(
      'jwt.refreshExpiresIn',
      '30d',
    );
    const expiresAt = this.calculateExpiry(refreshExpiresIn);
    const context = this.requestContext.get();

    const device =
      !options.existingSessionId && options.deviceInfo?.fingerprint
        ? await tx.device.upsert({
            where: { fingerprint: options.deviceInfo.fingerprint },
            update: {
              model: options.deviceInfo.model,
              vendor: options.deviceInfo.vendor,
              platform: options.deviceInfo.platform,
            },
            create: {
              fingerprint: options.deviceInfo.fingerprint,
              model: options.deviceInfo.model,
              vendor: options.deviceInfo.vendor,
              platform: options.deviceInfo.platform,
            },
          })
        : null;

    const session = options.existingSessionId
      ? await tx.session.update({
          where: { id: options.existingSessionId },
          data: {
            userId: user.id,
            isRevoked: false,
            revokedAt: null,
            lastActivity: new Date(),
            expiresAt,
            ipAddress: context?.ip,
            userAgent: context?.userAgent,
          },
        })
      : await tx.session.create({
          data: {
            userId: user.id,
            isRevoked: false,
            lastActivity: new Date(),
            expiresAt,
            deviceId: device?.id,
            ipAddress: context?.ip,
            platform: options.deviceInfo?.platform,
            deviceType: options.deviceInfo?.deviceType,
            userAgent: context?.userAgent,
          },
        });

    await tx.refreshToken.create({
      data: {
        userId: user.id,
        sessionId: session.id,
        familyId: options.familyId ?? randomUUID(),
        parentTokenId: options.parentTokenId,
        tokenHash: hashAuthToken(refreshToken),
        expiresAt,
        createdIp: context?.ip,
      },
    });

    const accessToken = await this.jwtService.signAsync(
      {
        sub: user.id,
        sid: session.id,
        ver: user.tokenVersion,
        sst: user.securityStamp,
        type: 'access',
        lang: language,
      },
      {
        secret: this.configService.getOrThrow<string>('jwt.accessSecret'),
        expiresIn: accessExpiresIn,
        issuer: this.configService.get<string>('jwt.issuer', 'smart-iam'),
        audience: this.configService.get<string>('jwt.audience', 'smart-web'),
      },
    );

    return {
      user,
      tokens: {
        accessToken,
        refreshToken,
        tokenType: 'Bearer',
        expiresIn: String(accessExpiresIn),
        sessionId: session.id,
      },
    };
  }

  private calculateExpiry(expiresIn: string): Date {
    const match = expiresIn.match(/^(\d+)([smhd])$/);
    if (!match) return new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

    const multipliers: Record<'s' | 'm' | 'h' | 'd', number> = {
      s: 1000,
      m: 60_000,
      h: 3_600_000,
      d: 86_400_000,
    };
    return new Date(
      Date.now() +
        Number(match[1]) * multipliers[match[2] as 's' | 'm' | 'h' | 'd'],
    );
  }
}
