import {
  ConflictException,
  Injectable,
  OnModuleDestroy,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';
import Redis from 'ioredis';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '@/database/prisma.service';
import {
  resolveLanguage,
  translateMessage,
  type LanguageCode,
} from '@/common/i18n/translations';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { AuthService } from '@/modules/auth/services/auth.service';
import { AuthOutboxService } from '@/modules/auth/services/auth-outbox.service';
import type { Prisma } from '@prisma/client';
import {
  buildGoogleUsernameBase,
  isLegacyGoogleUsername,
} from '@/modules/auth/utils/google-username.util';
import {
  PlatformIntegrationsService,
  type GoogleOAuthRuntimeConfig,
} from '@/modules/integrations/services/platform-integrations.service';
import { personalBillingAccountKey } from '@/modules/billing/platform-billing-account-key';

type OAuthChallenge = {
  language: LanguageCode;
  nonce: string;
  codeVerifier: string;
  createdAt: string;
};

@Injectable()
export class GoogleOAuthService implements OnModuleDestroy {
  private readonly redis: Redis;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly requestContext: RequestContextService,
    private readonly authService: AuthService,
    private readonly outbox: AuthOutboxService,
    private readonly integrations: PlatformIntegrationsService,
  ) {
    this.redis = new Redis({
      host: this.config.get<string>('REDIS_HOST', '127.0.0.1'),
      port: Number(this.config.get<string>('REDIS_PORT', '6379')),
      maxRetriesPerRequest: 2,
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis.quit();
  }

  async isAvailable(): Promise<boolean> {
    try {
      return Boolean(await this.integrations.googleOAuth());
    } catch {
      return false;
    }
  }

  async authorizationUrl(lang: string): Promise<string> {
    const google = await this.ensureConfigured();
    const language = resolveLanguage(lang);
    const state = this.randomBase64Url(32);
    const nonce = this.randomBase64Url(32);
    const codeVerifier = this.randomBase64Url(64);
    const codeChallenge = createHash('sha256')
      .update(codeVerifier)
      .digest('base64url');
    const challenge: OAuthChallenge = {
      language,
      nonce,
      codeVerifier,
      createdAt: new Date().toISOString(),
    };
    const ttl = google.stateTtlSeconds;
    await this.redis.set(
      this.stateKey(state),
      JSON.stringify(challenge),
      'EX',
      ttl,
      'NX',
    );

    const params = new URLSearchParams({
      client_id: google.clientId,
      redirect_uri: google.callbackUrl,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      nonce,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      access_type: 'offline',
      prompt: 'select_account',
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }

  async callback(input: { code?: string; state?: string; error?: string }) {
    const google = await this.ensureConfigured();
    if (!input.state)
      throw this.oauthError(
        'AUTH_OAUTH_STATE_INVALID',
        'auth.oauth.state.invalid',
        'az',
      );

    const rawChallenge = await this.redis.call(
      'GETDEL',
      this.stateKey(input.state),
    );
    if (typeof rawChallenge !== 'string')
      throw this.oauthError(
        'AUTH_OAUTH_STATE_INVALID',
        'auth.oauth.state.invalid',
        'az',
      );
    const challenge = JSON.parse(rawChallenge) as OAuthChallenge;
    if (input.error || !input.code) {
      await this.auditFailure(input.error ?? 'missing_code');
      throw this.oauthError(
        'AUTH_OAUTH_CALLBACK_FAILED',
        'auth.oauth.callback.failed',
        challenge.language,
      );
    }

    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: input.code,
        client_id: google.clientId,
        client_secret: google.clientSecret,
        redirect_uri: google.callbackUrl,
        grant_type: 'authorization_code',
        code_verifier: challenge.codeVerifier,
      }),
    });
    if (!tokenResponse.ok) {
      await this.auditFailure(`token_exchange_${tokenResponse.status}`);
      throw this.oauthError(
        'AUTH_OAUTH_CALLBACK_FAILED',
        'auth.oauth.callback.failed',
        challenge.language,
      );
    }
    const tokens = (await tokenResponse.json()) as { id_token?: string };
    if (!tokens.id_token)
      throw this.oauthError(
        'AUTH_OAUTH_IDENTITY_INVALID',
        'auth.oauth.identity.invalid',
        challenge.language,
      );

    const ticket = await new OAuth2Client(google.clientId).verifyIdToken({
      idToken: tokens.id_token,
      audience: google.clientId,
    });
    const payload = ticket.getPayload();
    if (
      !payload?.sub ||
      !payload.email ||
      payload.email_verified !== true ||
      payload.nonce !== challenge.nonce
    ) {
      await this.auditFailure('identity_claims_invalid');
      throw this.oauthError(
        'AUTH_OAUTH_IDENTITY_INVALID',
        'auth.oauth.identity.invalid',
        challenge.language,
      );
    }

    const userId = await this.linkOrCreate({
      providerUserId: payload.sub,
      email: payload.email.toLowerCase(),
      avatar: payload.picture,
      firstName: payload.given_name,
      lastName: payload.family_name,
      language: challenge.language,
    });
    const authResult = await this.authService.completeOAuthLogin(
      challenge.language,
      userId,
    );
    const handoffTicket = this.randomBase64Url(48);
    const handoffTtl = Number(
      this.config.get<string>('GOOGLE_OAUTH_HANDOFF_TTL_SECONDS', '60'),
    );
    await this.redis.set(
      this.handoffKey(handoffTicket),
      JSON.stringify(authResult),
      'EX',
      handoffTtl,
      'NX',
    );
    const frontendUrl = this.config
      .get<string>('APP_FRONTEND_URL', 'http://localhost:3001')
      .replace(/\/$/, '');
    return {
      url: `${frontendUrl}/auth/google/callback?ticket=${encodeURIComponent(handoffTicket)}`,
      statusCode: 302,
    };
  }

  async exchange(ticket: string) {
    const rawResult = await this.redis.call('GETDEL', this.handoffKey(ticket));
    if (typeof rawResult !== 'string')
      throw this.oauthError(
        'AUTH_OAUTH_HANDOFF_INVALID',
        'auth.oauth.callback.failed',
        'az',
      );
    return JSON.parse(rawResult) as unknown;
  }

  private async linkOrCreate(identity: {
    providerUserId: string;
    email: string;
    avatar?: string;
    firstName?: string;
    lastName?: string;
    language: LanguageCode;
  }): Promise<string> {
    return this.prisma.$transaction(async (tx) => {
      const provider = await tx.oAuthProvider.findUnique({
        where: {
          provider_providerUserId: {
            provider: 'GOOGLE',
            providerUserId: identity.providerUserId,
          },
        },
        include: { user: { include: { profile: true } } },
      });
      if (provider) {
        if (!provider.user.isActive || provider.user.deletedAt)
          throw this.oauthError(
            'AUTH_ACCOUNT_UNAVAILABLE',
            'auth.oauth.account.unavailable',
            identity.language,
          );
        await tx.oAuthProvider.update({
          where: { id: provider.id },
          data: {
            email: identity.email,
            emailVerified: true,
            avatar: identity.avatar,
          },
        });
        if (isLegacyGoogleUsername(provider.user.username)) {
          const username = await this.availableUsername(
            tx,
            identity,
            provider.user.id,
          );
          await tx.user.update({
            where: { id: provider.user.id },
            data: {
              username,
              profile: {
                upsert: {
                  create: {
                    firstName: identity.firstName,
                    lastName: identity.lastName,
                    avatar: identity.avatar,
                  },
                  update: {
                    firstName:
                      provider.user.profile?.firstName ?? identity.firstName,
                    lastName:
                      provider.user.profile?.lastName ?? identity.lastName,
                    avatar: provider.user.profile?.avatar ?? identity.avatar,
                  },
                },
              },
            },
          });
          await tx.auditLog.create({
            data: {
              userId: provider.user.id,
              action: 'AUTH_GOOGLE_USERNAME_UPGRADED',
              resource: 'User',
              resourceId: provider.user.id,
              ipAddress: this.requestContext.get()?.ip,
              status: 'SUCCESS',
              description: username,
            },
          });
        }
        await this.outbox.record(tx, {
          type: 'iam.auth.google_provider_refreshed.v1',
          aggregateType: 'User',
          aggregateId: provider.userId,
          userId: provider.userId,
        });
        return provider.userId;
      }

      let user = await tx.user.findUnique({ where: { email: identity.email } });
      let action = 'AUTH_GOOGLE_ACCOUNT_LINKED';
      if (user) {
        const conflictingProvider = await tx.oAuthProvider.findUnique({
          where: { userId_provider: { userId: user.id, provider: 'GOOGLE' } },
        });
        if (conflictingProvider)
          throw new ConflictException({
            code: 'AUTH_OAUTH_PROVIDER_CONFLICT',
            message: translateMessage(
              'auth.oauth.provider.conflict',
              identity.language,
            ),
          });
        if (!user.isActive || user.deletedAt)
          throw this.oauthError(
            'AUTH_ACCOUNT_UNAVAILABLE',
            'auth.oauth.account.unavailable',
            identity.language,
          );
        user = await tx.user.update({
          where: { id: user.id },
          data: { emailVerified: true },
        });
      } else {
        const defaultRole = await tx.role.findFirst({
          where: { isDefault: true },
        });
        if (!defaultRole) throw new Error('Default role is not configured.');
        const [language, freePlan] = await Promise.all([
          tx.language.findUnique({ where: { code: identity.language } }),
          tx.billingPlan.findFirst({
            where: { code: 'FREE', status: 'ACTIVE' },
          }),
        ]);
        if (!freePlan) throw new Error('FREE billing plan is not configured.');
        const username = await this.availableUsername(tx, identity);
        user = await tx.user.create({
          data: {
            username,
            email: identity.email,
            emailVerified: true,
            defaultLanguageId: language?.id,
            profile: {
              create: {
                firstName: identity.firstName,
                lastName: identity.lastName,
                avatar: identity.avatar,
              },
            },
            roles: { create: { roleId: defaultRole.id } },
            settings: { create: { languageId: language?.id } },
            notificationPreferences: { create: {} },
          },
        });
        await tx.platformBillingAccount.create({
          data: {
            key: personalBillingAccountKey(user.id),
            type: 'PERSONAL',
            name: `${user.username} personal`,
            ownerUserId: user.id,
            subscription: {
              create: {
                planId: freePlan.id,
                status: 'ACTIVE',
                currentPeriodStart: new Date(),
              },
            },
          },
        });
        action = 'AUTH_GOOGLE_USER_CREATED';
      }

      await tx.oAuthProvider.create({
        data: {
          userId: user.id,
          provider: 'GOOGLE',
          providerUserId: identity.providerUserId,
          email: identity.email,
          emailVerified: true,
          avatar: identity.avatar,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: user.id,
          action,
          resource: 'OAuthProvider',
          resourceId: user.id,
          ipAddress: this.requestContext.get()?.ip,
          status: 'SUCCESS',
        },
      });
      await this.outbox.record(tx, {
        type:
          action === 'AUTH_GOOGLE_USER_CREATED'
            ? 'iam.auth.google_user_created.v1'
            : 'iam.auth.google_account_linked.v1',
        aggregateType: 'User',
        aggregateId: user.id,
        userId: user.id,
      });
      return user.id;
    });
  }

  private async ensureConfigured(): Promise<GoogleOAuthRuntimeConfig> {
    const google = await this.integrations.googleOAuth();
    if (!google) {
      throw new ServiceUnavailableException({
        code: 'AUTH_GOOGLE_NOT_CONFIGURED',
        message: 'Google authentication is not configured.',
      });
    }
    return google;
  }

  private async availableUsername(
    tx: Prisma.TransactionClient,
    identity: {
      providerUserId: string;
      email: string;
      firstName?: string;
      lastName?: string;
    },
    currentUserId?: string,
  ): Promise<string> {
    const base = buildGoogleUsernameBase(identity);
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const suffix = attempt === 0 ? '' : String(attempt + 1);
      const candidate = `${base.slice(0, 30 - suffix.length)}${suffix}`;
      const existing = await tx.user.findUnique({
        where: { username: candidate },
        select: { id: true },
      });
      if (!existing || existing.id === currentUserId) return candidate;
    }
    const suffix = createHash('sha256')
      .update(identity.providerUserId)
      .digest('hex')
      .slice(0, 8);
    return `${base.slice(0, 21)}_${suffix}`;
  }

  private async auditFailure(description: string): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        action: 'AUTH_GOOGLE_LOGIN_FAILED',
        resource: 'OAuthProvider',
        ipAddress: this.requestContext.get()?.ip,
        status: 'FAILED',
        description,
      },
    });
  }

  private oauthError(
    code: string,
    key: Parameters<typeof translateMessage>[0],
    language: LanguageCode,
  ) {
    return new UnauthorizedException({
      code,
      message: translateMessage(key, language),
    });
  }

  private stateKey(state: string): string {
    return `auth:oauth:google:state:${createHash('sha256').update(state).digest('hex')}`;
  }

  private handoffKey(ticket: string): string {
    return `auth:oauth:google:handoff:${createHash('sha256').update(ticket).digest('hex')}`;
  }

  private randomBase64Url(size: number): string {
    return randomBytes(size).toString('base64url');
  }
}
