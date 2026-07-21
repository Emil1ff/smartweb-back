import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from 'crypto';
import * as bcrypt from 'bcryptjs';
import { authenticator } from 'otplib';
import * as QRCode from 'qrcode';
import { Prisma, type TwoFactorSecret } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import {
  buildLocalizedResponse,
  resolveLanguage,
  translateMessage,
  type LanguageCode,
} from '@/common/i18n/translations';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { TwoFactorChallengeService } from '@/modules/auth/services/two-factor/two-factor-challenge.service';
import { AuthService } from '@/modules/auth/services/auth.service';
import { TwoFactorCodeDto } from '@/modules/auth/dto/two-factor/two-factor-code.dto';
import { TwoFactorDisableDto } from '@/modules/auth/dto/two-factor/two-factor-disable.dto';
import { TwoFactorLoginDto } from '@/modules/auth/dto/two-factor/two-factor-login.dto';
import { AuthOutboxService } from '@/modules/auth/services/auth-outbox.service';

@Injectable()
export class TwoFactorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly requestContext: RequestContextService,
    private readonly challenges: TwoFactorChallengeService,
    private readonly authService: AuthService,
    private readonly outbox: AuthOutboxService,
  ) {}

  async setup(lang: string, actor: AuthenticatedUser) {
    const language = resolveLanguage(lang);
    const existing = await this.prisma.twoFactorSecret.findUnique({
      where: { userId: actor.id },
    });
    if (existing?.enabled)
      throw new ConflictException({
        code: 'AUTH_2FA_ALREADY_ENABLED',
        message: translateMessage('auth.2fa.already.enabled', language),
      });

    const secret = authenticator.generateSecret(20);
    const otpauthUri = authenticator.keyuri(actor.email, 'Smart Web', secret);
    const qrCodeDataUrl = await QRCode.toDataURL(otpauthUri, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 320,
    });
    await this.prisma.$transaction(async (tx) => {
      await tx.twoFactorSecret.upsert({
        where: { userId: actor.id },
        update: {
          secretEncrypted: this.encrypt(secret),
          enabled: false,
          enabledAt: null,
          lastUsedAt: null,
        },
        create: { userId: actor.id, secretEncrypted: this.encrypt(secret) },
      });
      await this.createAudit(tx, actor.id, 'AUTH_2FA_SETUP_STARTED');
      await this.outbox.record(tx, {
        type: 'iam.auth.2fa_setup_started.v1',
        aggregateType: 'TwoFactorSecret',
        aggregateId: actor.id,
        userId: actor.id,
      });
    });
    return buildLocalizedResponse(language, {
      success: true,
      messageKey: 'auth.2fa.setup.success',
      data: { secret, otpauthUri, qrCodeDataUrl },
    });
  }

  async enable(lang: string, dto: TwoFactorCodeDto, actor: AuthenticatedUser) {
    const language = resolveLanguage(lang);
    const factor = await this.prisma.twoFactorSecret.findUnique({
      where: { userId: actor.id },
    });
    if (!factor || factor.enabled)
      this.invalid(
        'AUTH_2FA_SETUP_REQUIRED',
        'auth.2fa.setup.required',
        language,
      );
    if (!this.verifyTotp(factor, dto.code))
      this.invalid('AUTH_2FA_CODE_INVALID', 'auth.2fa.code.invalid', language);

    const recoveryCodes = this.generateRecoveryCodes();
    const hashes = await Promise.all(
      recoveryCodes.map((code) => bcrypt.hash(code, 10)),
    );
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.twoFactorSecret.update({
        where: { id: factor.id },
        data: { enabled: true, enabledAt: now, lastUsedAt: null },
      });
      await tx.recoveryCode.deleteMany({ where: { twoFactorId: factor.id } });
      await tx.recoveryCode.createMany({
        data: hashes.map((codeHash) => ({ twoFactorId: factor.id, codeHash })),
      });
      await this.rotateSecurity(tx, actor.id, now, 'TWO_FACTOR_ENABLED');
      await this.createAudit(tx, actor.id, 'AUTH_2FA_ENABLED');
      await this.outbox.record(tx, {
        type: 'iam.auth.2fa_enabled.v1',
        aggregateType: 'TwoFactorSecret',
        aggregateId: factor.id,
        userId: actor.id,
      });
    });
    return buildLocalizedResponse(language, {
      success: true,
      messageKey: 'auth.2fa.enable.success',
      data: { recoveryCodes },
    });
  }

  async disable(
    lang: string,
    dto: TwoFactorDisableDto,
    actor: AuthenticatedUser,
  ) {
    const language = resolveLanguage(lang);
    this.requireRecentAuth(actor, language);
    const user = await this.prisma.user.findUnique({ where: { id: actor.id } });
    const factor = await this.prisma.twoFactorSecret.findUnique({
      where: { userId: actor.id },
    });
    if (
      !user?.passwordHash ||
      !(await bcrypt.compare(dto.password, user.passwordHash))
    )
      throw new UnauthorizedException({
        code: 'AUTH_CURRENT_PASSWORD_INVALID',
        message: translateMessage('auth.password.current.invalid', language),
      });
    if (
      !factor?.enabled ||
      !(await this.verifyFactorCode(factor, dto.code, false))
    )
      this.invalid('AUTH_2FA_CODE_INVALID', 'auth.2fa.code.invalid', language);

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.twoFactorSecret.delete({ where: { id: factor.id } });
      await this.rotateSecurity(tx, actor.id, now, 'TWO_FACTOR_DISABLED');
      await this.createAudit(tx, actor.id, 'AUTH_2FA_DISABLED');
      await this.outbox.record(tx, {
        type: 'iam.auth.2fa_disabled.v1',
        aggregateType: 'TwoFactorSecret',
        aggregateId: factor.id,
        userId: actor.id,
      });
    });
    return buildLocalizedResponse(language, {
      success: true,
      messageKey: 'auth.2fa.disable.success',
    });
  }

  async regenerateRecoveryCodes(
    lang: string,
    dto: TwoFactorDisableDto,
    actor: AuthenticatedUser,
  ) {
    const language = resolveLanguage(lang);
    this.requireRecentAuth(actor, language);
    const user = await this.prisma.user.findUnique({ where: { id: actor.id } });
    const factor = await this.prisma.twoFactorSecret.findUnique({
      where: { userId: actor.id },
    });
    if (
      !user?.passwordHash ||
      !(await bcrypt.compare(dto.password, user.passwordHash))
    )
      throw new UnauthorizedException({
        code: 'AUTH_CURRENT_PASSWORD_INVALID',
        message: translateMessage('auth.password.current.invalid', language),
      });
    if (!factor?.enabled || !(await this.consumeTotp(factor, dto.code)))
      this.invalid('AUTH_2FA_CODE_INVALID', 'auth.2fa.code.invalid', language);

    const recoveryCodes = this.generateRecoveryCodes();
    const hashes = await Promise.all(
      recoveryCodes.map((code) => bcrypt.hash(code, 10)),
    );
    await this.prisma.$transaction(async (tx) => {
      await tx.recoveryCode.deleteMany({ where: { twoFactorId: factor.id } });
      await tx.recoveryCode.createMany({
        data: hashes.map((codeHash) => ({ twoFactorId: factor.id, codeHash })),
      });
      await this.createAudit(
        tx,
        actor.id,
        'AUTH_2FA_RECOVERY_CODES_REGENERATED',
      );
      await this.outbox.record(tx, {
        type: 'iam.auth.2fa_recovery_codes_regenerated.v1',
        aggregateType: 'TwoFactorSecret',
        aggregateId: factor.id,
        userId: actor.id,
      });
    });
    return buildLocalizedResponse(language, {
      success: true,
      messageKey: 'auth.2fa.recovery.regenerated',
      data: { recoveryCodes },
    });
  }

  async verifyLogin(lang: string, dto: TwoFactorLoginDto) {
    const language = resolveLanguage(lang);
    const challenge = await this.challenges.get(dto.challengeToken);
    if (!challenge)
      throw new UnauthorizedException({
        code: 'AUTH_2FA_CHALLENGE_INVALID',
        message: translateMessage('auth.2fa.challenge.invalid', language),
      });
    const factor = await this.prisma.twoFactorSecret.findUnique({
      where: { userId: challenge.userId },
    });
    const valid = factor?.enabled
      ? await this.verifyFactorCode(factor, dto.code, true)
      : false;
    if (!valid) {
      const attempts = await this.challenges.fail(dto.challengeToken);
      await this.audit(
        challenge.userId,
        'AUTH_2FA_LOGIN_FAILED',
        'FAILED',
        'iam.auth.2fa_login_failed.v1',
      );
      throw new UnauthorizedException({
        code: 'AUTH_2FA_CODE_INVALID',
        message: translateMessage('auth.2fa.code.invalid', challenge.language),
        attempts,
      });
    }
    if (!(await this.challenges.consume(dto.challengeToken)))
      throw new UnauthorizedException({
        code: 'AUTH_2FA_CHALLENGE_INVALID',
        message: translateMessage(
          'auth.2fa.challenge.invalid',
          challenge.language,
        ),
      });
    return this.authService.completeTwoFactorLogin(
      challenge.language,
      challenge.userId,
      challenge.device,
    );
  }

  private async verifyFactorCode(
    factor: TwoFactorSecret,
    code: string,
    consumeRecovery: boolean,
  ): Promise<boolean> {
    if (/^\d{6}$/.test(code) && (await this.consumeTotp(factor, code)))
      return true;
    const codes = await this.prisma.recoveryCode.findMany({
      where: { twoFactorId: factor.id, used: false },
    });
    for (const recovery of codes) {
      if (await bcrypt.compare(code.toLowerCase(), recovery.codeHash)) {
        if (consumeRecovery) {
          const consumed = await this.prisma.recoveryCode.updateMany({
            where: { id: recovery.id, used: false },
            data: { used: true, usedAt: new Date() },
          });
          return consumed.count === 1;
        }
        return true;
      }
    }
    return false;
  }

  private verifyTotp(factor: TwoFactorSecret, code: string): boolean {
    authenticator.options = { window: 1 };
    return authenticator.verify({
      secret: this.decrypt(factor.secretEncrypted),
      token: code,
    });
  }

  private async consumeTotp(
    factor: TwoFactorSecret,
    code: string,
  ): Promise<boolean> {
    if (!/^\d{6}$/.test(code) || !this.verifyTotp(factor, code)) return false;
    const now = new Date();
    const currentStep = new Date(Math.floor(now.getTime() / 30_000) * 30_000);
    const claimed = await this.prisma.twoFactorSecret.updateMany({
      where: {
        id: factor.id,
        OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: currentStep } }],
      },
      data: { lastUsedAt: now },
    });
    return claimed.count === 1;
  }

  private requireRecentAuth(
    actor: AuthenticatedUser,
    language: LanguageCode,
  ): void {
    const limit = Number(
      this.config.get<string>('TWO_FACTOR_RECENT_AUTH_SECONDS', '600'),
    );
    if (Date.now() - actor.authenticatedAt.getTime() > limit * 1000)
      throw new UnauthorizedException({
        code: 'AUTH_RECENT_LOGIN_REQUIRED',
        message: translateMessage('auth.recent.required', language),
      });
  }

  private async rotateSecurity(
    tx: Prisma.TransactionClient,
    userId: string,
    now: Date,
    reason: string,
  ) {
    await tx.user.update({
      where: { id: userId },
      data: { securityStamp: randomUUID(), tokenVersion: { increment: 1 } },
    });
    await tx.session.updateMany({
      where: { userId, isRevoked: false },
      data: { isRevoked: true, revokedAt: now, revokeReason: reason },
    });
    await tx.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: now, revokeReason: reason },
    });
  }

  private generateRecoveryCodes(): string[] {
    return Array.from({ length: 10 }, () => {
      const value = randomBytes(6).toString('hex');
      return `${value.slice(0, 4)}-${value.slice(4, 8)}-${value.slice(8)}`;
    });
  }

  private encrypt(value: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey(), iv);
    const encrypted = Buffer.concat([
      cipher.update(value, 'utf8'),
      cipher.final(),
    ]);
    return `${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${encrypted.toString('base64url')}`;
  }

  private decrypt(value: string): string {
    const [iv, tag, encrypted] = value.split('.');
    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.encryptionKey(),
      Buffer.from(iv, 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(encrypted, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  }

  private encryptionKey(): Buffer {
    return Buffer.from(
      this.config.getOrThrow<string>('TWO_FACTOR_ENCRYPTION_KEY'),
      'hex',
    );
  }

  private invalid(
    code: string,
    key: Parameters<typeof translateMessage>[0],
    language: LanguageCode,
  ): never {
    throw new BadRequestException({
      code,
      message: translateMessage(key, language),
    });
  }

  private audit(
    userId: string,
    action: string,
    status = 'SUCCESS',
    eventType = 'iam.auth.2fa_event.v1',
  ) {
    return this.prisma.$transaction(async (tx) => {
      await this.createAudit(tx, userId, action, status);
      await this.outbox.record(tx, {
        type: eventType,
        aggregateType: 'TwoFactorSecret',
        aggregateId: userId,
        userId,
        payload: { status },
      });
    });
  }

  private createAudit(
    tx: Prisma.TransactionClient,
    userId: string,
    action: string,
    status = 'SUCCESS',
  ) {
    return tx.auditLog.create({
      data: {
        userId,
        action,
        resource: 'TwoFactorSecret',
        resourceId: userId,
        ipAddress: this.requestContext.get()?.ip,
        status,
      },
    });
  }
}
