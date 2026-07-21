import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma, User } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { LoginDto } from '@/modules/auth/dto/credentials/login.dto';
import { RegisterDto } from '@/modules/auth/dto/credentials/register.dto';
import { LogoutDto } from '@/modules/auth/dto/tokens/logout.dto';
import { RefreshTokenDto } from '@/modules/auth/dto/tokens/refresh-token.dto';
import {
  buildLocalizedResponse,
  resolveLanguage,
  type LanguageCode,
} from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';
import { ConfigService } from '@nestjs/config';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { DeviceInfoDto } from '@/modules/auth/dto/credentials/device-info.dto';
import { TwoFactorChallengeService } from '@/modules/auth/services/two-factor/two-factor-challenge.service';
import { AuthOutboxService } from '@/modules/auth/services/auth-outbox.service';
import { AUTH_EVENTS } from '@/modules/auth/constants/auth-events.constants';
import { TokenService } from '@/modules/auth/services/tokens/token.service';
import { RefreshTokenService } from '@/modules/auth/services/tokens/refresh-token.service';
import { TokenRevocationService } from '@/modules/auth/services/tokens/token-revocation.service';

type AuthActionResponse = {
  success: boolean;
  language: string;
  message: string;
  data?: Record<string, unknown>;
};

type AuthUser = {
  id: string;
  username: string;
  email: string;
  phoneNumber: string | null;
  emailVerified: boolean;
  phoneVerified: boolean;
};

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly requestContext: RequestContextService,
    private readonly twoFactorChallenges: TwoFactorChallengeService,
    private readonly outbox: AuthOutboxService,
    private readonly tokens: TokenService,
    private readonly refreshTokens: RefreshTokenService,
    private readonly revocations: TokenRevocationService,
  ) {}

  async register(
    lang: string,
    registerDto: RegisterDto,
  ): Promise<AuthActionResponse> {
    const language = resolveLanguage(lang);
    const username = registerDto.username.trim().toLowerCase();
    const email = registerDto.email.trim().toLowerCase();
    const passwordHash = await bcrypt.hash(registerDto.password, 12);

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const languageRecord = await tx.language.findUnique({
          where: { code: language },
        });
        const defaultRole = await tx.role.findFirst({
          where: { isDefault: true },
        });
        if (!defaultRole) throw new Error('Default role is not configured.');

        const user = await tx.user.create({
          data: {
            username,
            email,
            phoneNumber: registerDto.phoneNumber,
            passwordHash,
            defaultLanguageId: languageRecord?.id,
            profile: {
              create: {
                firstName: registerDto.firstName?.trim(),
                lastName: registerDto.lastName?.trim(),
              },
            },
            roles: {
              create: { roleId: defaultRole.id },
            },
            settings: {
              create: {
                languageId: languageRecord?.id,
              },
            },
            notificationPreferences: {
              create: {},
            },
          },
        });

        const issued = await this.tokens.issue(tx, user, language);
        const context = this.requestContext.get();
        await tx.auditLog.create({
          data: {
            userId: user.id,
            action: 'AUTH_REGISTERED',
            resource: 'User',
            resourceId: user.id,
            ipAddress: context?.ip,
            device: context?.userAgent,
            status: 'SUCCESS',
          },
        });
        await this.outbox.record(tx, {
          type: AUTH_EVENTS.REGISTERED,
          aggregateType: 'User',
          aggregateId: user.id,
          userId: user.id,
          payload: { sessionId: issued.tokens.sessionId },
        });
        return issued;
      });

      return this.successResponse(language, 'auth.register.success', {
        user: this.mapUser(result.user),
        tokens: result.tokens,
      });
    } catch (error) {
      this.handlePrismaUniqueError(error, language, 'auth.user.exists');
      throw error;
    }
  }

  async login(lang: string, loginDto: LoginDto): Promise<AuthActionResponse> {
    const language = resolveLanguage(lang);
    const identifier = loginDto.identifier.trim().toLowerCase();
    const user = await this.prisma.user.findFirst({
      where: {
        OR: [{ email: identifier }, { username: identifier }],
        deletedAt: null,
      },
    });

    if (!user || !user.passwordHash) {
      await bcrypt.hash(loginDto.password, 12);
      await this.recordFailedLogin(
        null,
        'INVALID_CREDENTIALS',
        loginDto.device,
      );
      throw new UnauthorizedException({
        code: 'AUTH_INVALID_CREDENTIALS',
        message: this.message('auth.invalid.credentials', language),
      });
    }

    if (
      !user.isActive ||
      (user.isLocked && (!user.lockoutEnd || user.lockoutEnd > new Date()))
    ) {
      await this.recordFailedLogin(
        user.id,
        'ACCOUNT_UNAVAILABLE',
        loginDto.device,
      );
      throw new UnauthorizedException({
        code: 'AUTH_INVALID_CREDENTIALS',
        message: this.message('auth.invalid.credentials', language),
      });
    }

    const passwordMatches = await bcrypt.compare(
      loginDto.password,
      user.passwordHash,
    );

    if (!passwordMatches) {
      await this.prisma.$transaction(async (tx) => {
        const updatedUser = await tx.user.update({
          where: { id: user.id },
          data: { failedLoginCount: { increment: 1 } },
        });
        const maxAttempts = this.configService.get<number>(
          'auth.maxFailedLoginAttempts',
          5,
        );
        if (updatedUser.failedLoginCount >= maxAttempts) {
          const lockoutMinutes = this.configService.get<number>(
            'auth.lockoutMinutes',
            15,
          );
          await tx.user.update({
            where: { id: user.id },
            data: {
              isLocked: true,
              lockoutEnd: new Date(Date.now() + lockoutMinutes * 60_000),
            },
          });
        }
        await this.createLoginHistory(
          tx,
          user.id,
          null,
          false,
          'INVALID_CREDENTIALS',
          loginDto.device,
        );
      });
      throw new UnauthorizedException({
        code: 'AUTH_INVALID_CREDENTIALS',
        message: this.message('auth.invalid.credentials', language),
      });
    }

    const twoFactor = await this.prisma.twoFactorSecret.findUnique({
      where: { userId: user.id },
      select: { enabled: true },
    });
    if (twoFactor?.enabled) {
      if (user.failedLoginCount > 0) {
        await this.prisma.user.update({
          where: { id: user.id },
          data: { failedLoginCount: 0, lockoutEnd: null, isLocked: false },
        });
      }
      const challenge = await this.twoFactorChallenges.create({
        userId: user.id,
        language,
        device: loginDto.device,
      });
      await this.prisma.$transaction(async (tx) => {
        await tx.auditLog.create({
          data: {
            userId: user.id,
            action: 'AUTH_2FA_CHALLENGE_CREATED',
            resource: 'User',
            resourceId: user.id,
            ipAddress: this.requestContext.get()?.ip,
            status: 'SUCCESS',
          },
        });
        await this.outbox.record(tx, {
          type: 'iam.auth.2fa_challenge_created.v1',
          aggregateType: 'User',
          aggregateId: user.id,
          userId: user.id,
        });
      });
      return buildLocalizedResponse(language, {
        success: true,
        messageKey: 'auth.2fa.login.required',
        data: {
          requiresTwoFactor: true,
          challengeToken: challenge.token,
          expiresIn: challenge.expiresIn,
        },
      });
    }

    const result = await this.prisma.$transaction(async (tx) => {
      if (user.failedLoginCount > 0) {
        await tx.user.update({
          where: { id: user.id },
          data: { failedLoginCount: 0, lockoutEnd: null, isLocked: false },
        });
      }
      const issued = await this.tokens.issue(tx, user, language, {
        deviceInfo: loginDto.device,
      });
      await this.createLoginHistory(
        tx,
        user.id,
        issued.tokens.sessionId,
        true,
        null,
        loginDto.device,
      );
      const context = this.requestContext.get();
      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'AUTH_LOGIN_SUCCEEDED',
          resource: 'Session',
          resourceId: issued.tokens.sessionId,
          ipAddress: context?.ip,
          device: context?.userAgent,
          status: 'SUCCESS',
        },
      });
      await this.outbox.record(tx, {
        type: 'iam.auth.login_succeeded.v1',
        aggregateType: 'Session',
        aggregateId: issued.tokens.sessionId,
        userId: user.id,
      });
      return issued;
    });

    return this.successResponse(language, 'auth.login.success', {
      user: this.mapUser(user),
      tokens: result.tokens,
    });
  }

  async refresh(
    lang: string,
    refreshTokenDto: RefreshTokenDto,
  ): Promise<AuthActionResponse> {
    const language = resolveLanguage(lang);
    const result = await this.refreshTokens.rotate(
      language,
      refreshTokenDto.refreshToken,
    );

    return this.successResponse(language, 'auth.refresh.success', {
      user: this.mapUser(result.user),
      tokens: result.tokens,
    });
  }

  async logout(
    lang: string,
    _logoutDto: LogoutDto,
    userId: string,
    currentSessionId: string,
  ): Promise<AuthActionResponse> {
    const language = resolveLanguage(lang);
    await this.revocations.logout(userId, currentSessionId);

    return buildLocalizedResponse(language, {
      success: true,
      messageKey: 'auth.logout.success',
      data: {
        sessionId: currentSessionId,
      },
    });
  }

  async completeOAuthLogin(
    lang: string,
    userId: string,
  ): Promise<AuthActionResponse> {
    const language = resolveLanguage(lang);
    const result = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findFirstOrThrow({
        where: { id: userId, isActive: true, deletedAt: null },
      });
      const issued = await this.tokens.issue(tx, user, language);
      await this.createLoginHistory(
        tx,
        user.id,
        issued.tokens.sessionId,
        true,
        null,
      );
      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'AUTH_GOOGLE_LOGIN_SUCCESS',
          resource: 'User',
          resourceId: user.id,
          ipAddress: this.requestContext.get()?.ip,
          status: 'SUCCESS',
        },
      });
      await this.outbox.record(tx, {
        type: 'iam.auth.google_login_succeeded.v1',
        aggregateType: 'Session',
        aggregateId: issued.tokens.sessionId,
        userId: user.id,
      });
      return issued;
    });

    return this.successResponse(language, 'auth.login.success', {
      user: this.mapUser(result.user),
      tokens: result.tokens,
    });
  }

  async completeTwoFactorLogin(
    lang: string,
    userId: string,
    device?: DeviceInfoDto,
  ): Promise<AuthActionResponse> {
    const language = resolveLanguage(lang);
    const result = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findFirstOrThrow({
        where: { id: userId, isActive: true, deletedAt: null },
      });
      const issued = await this.tokens.issue(tx, user, language, {
        deviceInfo: device,
      });
      await this.createLoginHistory(
        tx,
        user.id,
        issued.tokens.sessionId,
        true,
        null,
        device,
      );
      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'AUTH_2FA_LOGIN_SUCCESS',
          resource: 'Session',
          resourceId: issued.tokens.sessionId,
          ipAddress: this.requestContext.get()?.ip,
          status: 'SUCCESS',
        },
      });
      await this.outbox.record(tx, {
        type: 'iam.auth.2fa_login_succeeded.v1',
        aggregateType: 'Session',
        aggregateId: issued.tokens.sessionId,
        userId: user.id,
      });
      return issued;
    });
    return this.successResponse(language, 'auth.login.success', {
      user: this.mapUser(result.user),
      tokens: result.tokens,
    });
  }

  async completeQrLogin(
    lang: string,
    userId: string,
    device?: DeviceInfoDto,
  ): Promise<AuthActionResponse> {
    const language = resolveLanguage(lang);
    const result = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findFirstOrThrow({
        where: { id: userId, isActive: true, deletedAt: null },
      });
      const issued = await this.tokens.issue(tx, user, language, {
        deviceInfo: device,
      });
      await this.createLoginHistory(
        tx,
        user.id,
        issued.tokens.sessionId,
        true,
        null,
        device,
      );
      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'AUTH_QR_LOGIN_SUCCESS',
          resource: 'Session',
          resourceId: issued.tokens.sessionId,
          ipAddress: this.requestContext.get()?.ip,
          status: 'SUCCESS',
        },
      });
      await this.outbox.record(tx, {
        type: 'iam.auth.qr_login_succeeded.v1',
        aggregateType: 'Session',
        aggregateId: issued.tokens.sessionId,
        userId: user.id,
      });
      return issued;
    });
    return this.successResponse(language, 'auth.login.success', {
      user: this.mapUser(result.user),
      tokens: result.tokens,
    });
  }

  private successResponse(
    language: LanguageCode,
    messageKey:
      'auth.register.success' | 'auth.login.success' | 'auth.refresh.success',
    data: Record<string, unknown>,
  ): AuthActionResponse {
    return buildLocalizedResponse(language, {
      success: true,
      messageKey,
      data,
    });
  }

  private mapUser(user: User): AuthUser {
    return {
      id: user.id,
      username: user.username,
      email: user.email,
      phoneNumber: user.phoneNumber,
      emailVerified: user.emailVerified,
      phoneVerified: user.phoneVerified,
    };
  }

  private async recordFailedLogin(
    userId: string | null,
    reason: string,
    device?: DeviceInfoDto,
  ): Promise<void> {
    await this.prisma.$transaction((tx) =>
      this.createLoginHistory(tx, userId, null, false, reason, device),
    );
  }

  private async createLoginHistory(
    tx: Prisma.TransactionClient,
    userId: string | null,
    sessionId: string | null,
    success: boolean,
    failureReason: string | null,
    device?: DeviceInfoDto,
  ): Promise<void> {
    const context = this.requestContext.get();
    await tx.loginHistory.create({
      data: {
        userId,
        sessionId,
        ip: context?.ip,
        device: device?.model ?? device?.platform,
        os: device?.platform,
        success,
        failureReason,
      },
    });
    if (!success) {
      await tx.auditLog.create({
        data: {
          userId,
          action: 'AUTH_LOGIN_FAILED',
          resource: 'User',
          resourceId: userId,
          ipAddress: context?.ip,
          device: context?.userAgent,
          status: 'FAILED',
          description: failureReason,
        },
      });
      await this.outbox.record(tx, {
        type: 'iam.auth.login_failed.v1',
        aggregateType: 'User',
        aggregateId: userId ?? 'anonymous',
        userId,
        payload: { failureReason },
      });
    }
  }

  private message(
    key:
      | 'auth.user.exists'
      | 'auth.invalid.credentials'
      | 'auth.refresh.invalid'
      | 'auth.refresh.reused'
      | 'auth.logout.invalid',
    language: LanguageCode,
  ): string {
    return buildLocalizedResponse(language, {
      success: false,
      messageKey: key,
    }).message;
  }

  private handlePrismaUniqueError(
    error: unknown,
    language: LanguageCode,
    key: 'auth.user.exists',
  ): void {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === 'P2002'
    ) {
      throw new ConflictException({
        code: 'AUTH_USER_EXISTS',
        message: this.message(key, language),
      });
    }
  }
}
