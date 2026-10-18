import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  type PlatformIntegration,
  PlatformIntegrationKind,
  PlatformIntegrationStatus,
  Prisma,
} from '@prisma/client';
import { createTransport } from 'nodemailer';
import { ConfigService } from '@nestjs/config';
import { isEmail } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import {
  buildLocalizedResponse,
  resolveLanguage,
  type TranslationKey,
} from '@/common/i18n/translations';
import {
  PlatformIntegrationTestDto,
  UpsertPlatformIntegrationDto,
} from '@/modules/integrations/dto/platform-integration.dto';
import { IntegrationCredentialVaultService } from '@/modules/integrations/services/integration-credential-vault.service';

type IntegrationConfig = Record<string, unknown>;

const MAIL_DELIVERY_ACTIVE_SLOT = 'MAIL_DELIVERY';
const RESEND_API_BASE_URL = 'https://api.resend.com';
const RESEND_WEBHOOK_SECRET_OVERLAP_MS = 24 * 60 * 60 * 1000;
const RESEND_RESPONSE_BODY_MAX_LENGTH = 16_384;
const RESEND_PROVIDER_ID_MAX_LENGTH = 256;

export type AiRuntimeConfig = {
  provider: 'OPENAI' | 'GROQ';
  apiStyle: 'RESPONSES' | 'CHAT_COMPLETIONS';
  baseUrl: string;
  apiKey: string;
  model: string;
  instructions?: string;
  dailyRequestLimit: number;
  maxOutputTokens: number;
};

export type SmtpRuntimeConfig = {
  configurationVersion: number;
  host: string;
  port: number;
  secure: boolean;
  requireTls: boolean;
  from: string;
  username: string;
  password: string;
};

export type ResendRuntimeConfig = {
  provider: 'RESEND';
  configurationVersion: number;
  from: string;
  replyTo?: string;
  apiKey: string;
  webhookSecret?: string;
};

export type MailDeliveryRuntimeConfig =
  ({ provider: 'SMTP' } & SmtpRuntimeConfig) | ResendRuntimeConfig;

export type GoogleOAuthRuntimeConfig = {
  clientId: string;
  clientSecret: string;
  callbackUrl: string;
  stateTtlSeconds: number;
};

@Injectable()
export class PlatformIntegrationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vault: IntegrationCredentialVaultService,
    private readonly config: ConfigService,
    private readonly context: RequestContextService,
  ) {}

  async list(lang: string) {
    const integrations = await this.prisma.platformIntegration.findMany({
      orderBy: { kind: 'asc' },
    });
    return this.response(lang, 'billing.providers.retrieved', {
      integrations: integrations.map((item) => this.map(item)),
      supportedKinds: Object.values(PlatformIntegrationKind),
    });
  }

  async upsert(
    lang: string,
    actor: AuthenticatedUser,
    kindValue: string,
    dto: UpsertPlatformIntegrationDto,
  ) {
    const kind = this.kind(kindValue);
    const displayName = dto.displayName.trim();
    if (!displayName)
      throw new BadRequestException({
        code: 'PLATFORM_INTEGRATION_DISPLAY_NAME_INVALID',
        message: 'Integration display name must not be blank.',
      });
    const current = await this.prisma.platformIntegration.findUnique({
      where: { kind },
    });
    if (current && dto.version === undefined) this.versionConflict();
    if (current && dto.version !== current.version) this.versionConflict();
    const publicConfig = this.validatePublicConfig(
      kind,
      dto.publicConfig ??
        (current ? this.configObject(current.publicConfig) : {}),
    );
    const currentCredentials = current
      ? (this.vault.decrypt(`platform-integration:${kind}`, current) ?? {})
      : {};
    const mergedCredentials = this.mergeCredentials(
      kind,
      currentCredentials,
      dto.credentials,
    );
    this.validateCredentialFormats(kind, mergedCredentials);
    const credentialsChanged = Boolean(
      dto.credentials &&
      Object.keys(dto.credentials).some(
        (key) => currentCredentials[key]?.trim() !== mergedCredentials[key],
      ),
    );
    const credentialData = credentialsChanged
      ? this.vault.encrypt(`platform-integration:${kind}`, mergedCredentials)
      : {};
    const materialResendChange = Boolean(
      current &&
      kind === PlatformIntegrationKind.RESEND &&
      (credentialsChanged ||
        !this.sameResendPublicConfig(current.publicConfig, publicConfig)),
    );
    const materialSmtpChange = Boolean(
      current &&
      kind === PlatformIntegrationKind.SMTP &&
      (credentialsChanged ||
        !this.sameSmtpPublicConfig(current.publicConfig, publicConfig)),
    );
    const materialMailChange = materialResendChange || materialSmtpChange;
    const automaticallyDisabled = Boolean(
      materialResendChange &&
      current?.status === PlatformIntegrationStatus.ACTIVE,
    );

    const integration = await this.prisma
      .$transaction(async (tx) => {
        let saved: PlatformIntegration;
        if (current) {
          const claimed = await tx.platformIntegration.updateMany({
            where: { id: current.id, version: dto.version },
            data: {
              displayName,
              publicConfig: publicConfig as Prisma.InputJsonValue,
              ...credentialData,
              ...(credentialsChanged
                ? { credentialVersion: { increment: 1 } }
                : {}),
              ...(materialMailChange
                ? { configurationVersion: { increment: 1 } }
                : {}),
              ...(materialResendChange
                ? {
                    lastValidatedAt: null,
                    lastErrorCode: null,
                    ...(automaticallyDisabled
                      ? {
                          status: PlatformIntegrationStatus.DISABLED,
                          activeSlot: null,
                        }
                      : {}),
                  }
                : {}),
              version: { increment: 1 },
              updatedBy: actor.id,
            },
          });
          if (claimed.count !== 1) this.versionConflict();
          const updated = await tx.platformIntegration.findUnique({
            where: { id: current.id },
          });
          if (!updated) this.versionConflict();
          saved = updated;
        } else {
          saved = await tx.platformIntegration.create({
            data: {
              kind,
              displayName,
              publicConfig: publicConfig as Prisma.InputJsonValue,
              ...credentialData,
              createdBy: actor.id,
              updatedBy: actor.id,
            },
          });
        }
        await this.audit(
          tx,
          actor.id,
          'PLATFORM_INTEGRATION_CONFIGURED',
          saved.id,
          {
            kind,
            credentialsChanged,
            materialConfigurationChanged: materialResendChange,
            automaticallyDisabled,
          },
        );
        await tx.outboxEvent.create({
          data: {
            eventType: 'platform.integration.updated.v1',
            aggregateType: 'PlatformIntegration',
            aggregateId: saved.id,
            payload: {
              kind,
              status: saved.status,
              actorId: actor.id,
            },
          },
        });
        return saved;
      })
      .catch((error: unknown) => {
        if (this.isUniqueConflict(error)) this.versionConflict();
        throw error;
      });
    return this.response(lang, 'billing.provider.saved', {
      integration: this.map(integration),
    });
  }

  async activate(
    lang: string,
    actor: AuthenticatedUser,
    kindValue: string,
    version: number,
  ) {
    return this.setStatus(lang, actor, kindValue, version, true);
  }

  async disable(
    lang: string,
    actor: AuthenticatedUser,
    kindValue: string,
    version: number,
  ) {
    return this.setStatus(lang, actor, kindValue, version, false);
  }

  async test(
    lang: string,
    actor: AuthenticatedUser,
    kindValue: string,
    dto: PlatformIntegrationTestDto,
  ) {
    const kind = this.kind(kindValue);
    const integration = await this.find(kind);
    if (integration.version !== dto.version) this.versionConflict();
    const resendRecipient = dto.recipient?.trim();
    if (
      kind === PlatformIntegrationKind.RESEND &&
      (!resendRecipient ||
        resendRecipient.length > 254 ||
        !isEmail(resendRecipient))
    )
      throw new BadRequestException({
        code: 'RESEND_TEST_RECIPIENT_REQUIRED',
        message: 'A valid recipient is required for a Resend delivery test.',
      });
    try {
      const validation = await this.verify(kind, integration, dto);
      const saved = await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.platformIntegration.updateMany({
          where: { id: integration.id, version: dto.version },
          data: {
            lastValidatedAt: new Date(),
            lastErrorCode: null,
            updatedBy: actor.id,
          },
        });
        if (claimed.count !== 1) this.versionConflict();
        const updated = await tx.platformIntegration.findUnique({
          where: { id: integration.id },
        });
        if (!updated) this.versionConflict();
        await this.audit(
          tx,
          actor.id,
          'PLATFORM_INTEGRATION_TEST_SUCCEEDED',
          updated.id,
          { kind },
        );
        return updated;
      });
      return this.response(lang, 'billing.provider.saved', {
        integration: this.map(saved),
        validation: { ok: true, ...validation },
      });
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      const errorCode =
        error instanceof Error ? error.name : 'INTEGRATION_TEST_FAILED';
      const saved = await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.platformIntegration.updateMany({
          where: { id: integration.id, version: dto.version },
          data: {
            lastValidatedAt: new Date(),
            lastErrorCode: errorCode.slice(0, 100),
            status:
              integration.status === PlatformIntegrationStatus.ACTIVE
                ? PlatformIntegrationStatus.ERROR
                : integration.status,
            version: { increment: 1 },
            updatedBy: actor.id,
          },
        });
        if (claimed.count !== 1) this.versionConflict();
        const updated = await tx.platformIntegration.findUnique({
          where: { id: integration.id },
        });
        if (!updated) this.versionConflict();
        await this.audit(
          tx,
          actor.id,
          'PLATFORM_INTEGRATION_TEST_FAILED',
          updated.id,
          { kind, errorCode },
        );
        return updated;
      });
      throw new BadRequestException({
        code: 'PLATFORM_INTEGRATION_TEST_FAILED',
        message: 'Integration connection test failed.',
        integration: this.map(saved),
      });
    }
  }

  async ai(): Promise<AiRuntimeConfig | undefined> {
    return (await this.groq()) ?? this.openAi();
  }

  async groq(): Promise<AiRuntimeConfig | undefined> {
    return this.aiProvider(
      PlatformIntegrationKind.GROQ,
      'https://api.groq.com/openai/v1',
      'CHAT_COMPLETIONS',
    );
  }

  async openAi(): Promise<AiRuntimeConfig | undefined> {
    return this.aiProvider(
      PlatformIntegrationKind.OPENAI,
      'https://api.openai.com/v1',
      'RESPONSES',
    );
  }

  private async aiProvider(
    kind: PlatformIntegrationKind,
    baseUrl: string,
    apiStyle: AiRuntimeConfig['apiStyle'],
  ): Promise<AiRuntimeConfig | undefined> {
    const integration = await this.active(kind);
    if (integration) {
      const credentials = this.vault.decrypt(
        `platform-integration:${integration.kind}`,
        integration,
      );
      const config = this.configObject(integration.publicConfig);
      if (credentials?.apiKey && typeof config.model === 'string')
        return {
          provider: kind === PlatformIntegrationKind.GROQ ? 'GROQ' : 'OPENAI',
          apiStyle,
          baseUrl,
          apiKey: credentials.apiKey,
          model: config.model,
          dailyRequestLimit:
            typeof config.dailyRequestLimit === 'number'
              ? config.dailyRequestLimit
              : 100,
          maxOutputTokens:
            typeof config.maxOutputTokens === 'number'
              ? config.maxOutputTokens
              : 6000,
          ...(typeof config.instructions === 'string'
            ? { instructions: config.instructions }
            : {}),
        };
    }
    return undefined;
  }

  async smtp(): Promise<SmtpRuntimeConfig | undefined> {
    const delivery = await this.mailDelivery();
    if (!delivery || delivery.provider !== 'SMTP') return undefined;
    return {
      configurationVersion: delivery.configurationVersion,
      host: delivery.host,
      port: delivery.port,
      secure: delivery.secure,
      requireTls: delivery.requireTls,
      from: delivery.from,
      username: delivery.username,
      password: delivery.password,
    };
  }

  async resend(): Promise<ResendRuntimeConfig | undefined> {
    const delivery = await this.mailDelivery();
    return delivery?.provider === 'RESEND' ? delivery : undefined;
  }

  async resendWebhookSecrets(): Promise<readonly string[] | undefined> {
    const integration = await this.prisma.platformIntegration.findUnique({
      where: { kind: PlatformIntegrationKind.RESEND },
    });
    if (!integration) return undefined;
    const credentials = this.vault.decrypt(
      `platform-integration:${PlatformIntegrationKind.RESEND}`,
      integration,
    );
    const webhookSecret = credentials?.webhookSecret?.trim();
    const previousWebhookSecret = credentials?.previousWebhookSecret?.trim();
    const previousWebhookSecretExpiresAt =
      credentials?.previousWebhookSecretExpiresAt;
    const secrets = [
      ...(webhookSecret && this.isValidResendWebhookSecret(webhookSecret)
        ? [webhookSecret]
        : []),
      ...(previousWebhookSecret &&
      this.isValidResendWebhookSecret(previousWebhookSecret) &&
      typeof previousWebhookSecretExpiresAt === 'string' &&
      new Date(previousWebhookSecretExpiresAt).getTime() > Date.now() &&
      previousWebhookSecret !== webhookSecret
        ? [previousWebhookSecret]
        : []),
    ];
    return secrets.length ? secrets : undefined;
  }

  async mailDelivery(): Promise<MailDeliveryRuntimeConfig | undefined> {
    const integrations = await this.prisma.platformIntegration.findMany({
      where: {
        OR: [
          {
            kind: {
              in: [
                PlatformIntegrationKind.SMTP,
                PlatformIntegrationKind.RESEND,
              ],
            },
          },
          { activeSlot: MAIL_DELIVERY_ACTIVE_SLOT },
        ],
      },
    });
    if (integrations.length) {
      const selected = integrations.filter(
        (integration) => integration.activeSlot === MAIL_DELIVERY_ACTIVE_SLOT,
      );
      const active = integrations.filter(
        (integration) =>
          integration.status === PlatformIntegrationStatus.ACTIVE,
      );
      const inconsistentSlot = integrations.some(
        (integration) =>
          integration.activeSlot !== null &&
          integration.activeSlot !== MAIL_DELIVERY_ACTIVE_SLOT,
      );
      if (
        selected.length === 1 &&
        active.length === 1 &&
        selected[0].id === active[0].id &&
        !inconsistentSlot
      ) {
        const provider = selected[0];
        if (provider.kind === PlatformIntegrationKind.SMTP)
          return { provider: 'SMTP', ...this.asSmtp(provider) };
        if (provider.kind === PlatformIntegrationKind.RESEND)
          return this.asResend(provider);
        return undefined;
      }

      // Once an administrator has selected, disabled, or broken a DB-backed
      // mail provider, environment SMTP must never silently take over. A lone
      // RESEND draft is the rollout exception: merely preparing it must not
      // interrupt the legacy environment transport.
      if (
        selected.length > 0 ||
        active.length > 0 ||
        inconsistentSlot ||
        integrations.some(
          (integration) =>
            integration.kind === PlatformIntegrationKind.SMTP ||
            (integration.kind === PlatformIntegrationKind.RESEND &&
              integration.status !== PlatformIntegrationStatus.DRAFT),
        )
      )
        return undefined;
    }

    const smtp = this.environmentSmtp();
    return smtp ? { provider: 'SMTP', ...smtp } : undefined;
  }

  private environmentSmtp(): SmtpRuntimeConfig | undefined {
    const host = this.config.get<string>('SMTP_HOST');
    if (this.config.get<string>('SMTP_ENABLED', 'false') !== 'true' || !host)
      return undefined;
    const smtp = {
      host,
      port: Number(this.config.get<string>('SMTP_PORT', '587')),
      secure: this.config.get<string>('SMTP_SECURE', 'false') === 'true',
      requireTls:
        this.config.get<string>('SMTP_REQUIRE_TLS', 'false') === 'true',
      from: this.config.get<string>('SMTP_FROM', 'no-reply@smartweb.local'),
      username: this.config.getOrThrow<string>('SMTP_USER'),
      password: this.config.getOrThrow<string>('SMTP_PASSWORD'),
    };
    return {
      configurationVersion: Number(
        this.config.get<string>('SMTP_CONFIGURATION_VERSION', '1'),
      ),
      ...smtp,
    };
  }

  async googleOAuth(): Promise<GoogleOAuthRuntimeConfig | undefined> {
    const integration = await this.active(PlatformIntegrationKind.GOOGLE_OAUTH);
    if (integration) {
      const credentials = this.vault.decrypt(
        `platform-integration:${integration.kind}`,
        integration,
      );
      const config = this.configObject(integration.publicConfig);
      if (
        credentials?.clientSecret &&
        typeof config.clientId === 'string' &&
        typeof config.callbackUrl === 'string'
      )
        return {
          clientId: config.clientId,
          clientSecret: credentials.clientSecret,
          callbackUrl: config.callbackUrl,
          stateTtlSeconds:
            typeof config.stateTtlSeconds === 'number'
              ? config.stateTtlSeconds
              : 600,
        };
    }
    if (this.config.get<string>('GOOGLE_OAUTH_ENABLED', 'false') !== 'true')
      return undefined;
    return {
      clientId: this.config.getOrThrow<string>('GOOGLE_CLIENT_ID'),
      clientSecret: this.config.getOrThrow<string>('GOOGLE_CLIENT_SECRET'),
      callbackUrl: this.config.getOrThrow<string>('GOOGLE_CALLBACK_URL'),
      stateTtlSeconds: Number(
        this.config.get<string>('GOOGLE_OAUTH_STATE_TTL_SECONDS', '600'),
      ),
    };
  }

  private async setStatus(
    lang: string,
    actor: AuthenticatedUser,
    kindValue: string,
    version: number,
    active: boolean,
  ) {
    const kind = this.kind(kindValue);
    const current = await this.find(kind);
    if (current.version !== version) this.versionConflict();
    if (active) {
      if (kind === PlatformIntegrationKind.RESEND)
        this.assertResendActivationConfigured(current);
      else this.assertConfigured(kind, current);
    }
    const integration = await this.prisma
      .$transaction(async (tx) => {
        const mailDelivery = this.isMailDeliveryKind(kind);
        const displaced =
          active && mailDelivery
            ? await tx.platformIntegration.findMany({
                where: {
                  activeSlot: MAIL_DELIVERY_ACTIVE_SLOT,
                  id: { not: current.id },
                },
              })
            : [];
        if (active && mailDelivery)
          await tx.platformIntegration.updateMany({
            where: {
              activeSlot: MAIL_DELIVERY_ACTIVE_SLOT,
              id: { not: current.id },
            },
            data: {
              status: PlatformIntegrationStatus.DISABLED,
              activeSlot: null,
              lastErrorCode: null,
              version: { increment: 1 },
              updatedBy: actor.id,
            },
          });

        const claimed = await tx.platformIntegration.updateMany({
          where: { id: current.id, version },
          data: {
            status: active
              ? PlatformIntegrationStatus.ACTIVE
              : PlatformIntegrationStatus.DISABLED,
            activeSlot:
              active && mailDelivery ? MAIL_DELIVERY_ACTIVE_SLOT : null,
            lastErrorCode: null,
            version: { increment: 1 },
            updatedBy: actor.id,
          },
        });
        if (claimed.count !== 1) this.versionConflict();
        const updated = await tx.platformIntegration.findUnique({
          where: { id: current.id },
        });
        if (!updated) this.versionConflict();

        for (const replaced of displaced) {
          await this.audit(
            tx,
            actor.id,
            'PLATFORM_INTEGRATION_DISABLED',
            replaced.id,
            {
              kind: replaced.kind,
              reason: 'MAIL_DELIVERY_PROVIDER_REPLACED',
              replacedBy: kind,
            },
          );
          await tx.outboxEvent.create({
            data: {
              eventType: 'platform.integration.disabled.v1',
              aggregateType: 'PlatformIntegration',
              aggregateId: replaced.id,
              payload: {
                kind: replaced.kind,
                status: PlatformIntegrationStatus.DISABLED,
                reason: 'MAIL_DELIVERY_PROVIDER_REPLACED',
                actorId: actor.id,
              },
            },
          });
        }
        await this.audit(
          tx,
          actor.id,
          active
            ? 'PLATFORM_INTEGRATION_ACTIVATED'
            : 'PLATFORM_INTEGRATION_DISABLED',
          updated.id,
          { kind },
        );
        await tx.outboxEvent.create({
          data: {
            eventType: active
              ? 'platform.integration.activated.v1'
              : 'platform.integration.disabled.v1',
            aggregateType: 'PlatformIntegration',
            aggregateId: updated.id,
            payload: {
              kind,
              status: updated.status,
              actorId: actor.id,
            },
          },
        });
        return updated;
      })
      .catch((error: unknown) => {
        if (this.isUniqueConflict(error))
          throw new ConflictException({
            code: 'PLATFORM_INTEGRATION_ACTIVATION_CONFLICT',
            message:
              'Another mail delivery provider was activated concurrently. Reload and retry.',
          });
        throw error;
      });
    return this.response(lang, 'billing.provider.saved', {
      integration: this.map(integration),
    });
  }

  private async verify(
    kind: PlatformIntegrationKind,
    integration: {
      id: string;
      version: number;
      publicConfig: Prisma.JsonValue | null;
      credentialsCiphertext: string | null;
      credentialsIv: string | null;
      credentialsAuthTag: string | null;
    },
    dto: PlatformIntegrationTestDto,
  ) {
    this.assertConfigured(kind, integration);
    if (kind === PlatformIntegrationKind.SMTP) {
      const config = this.asSmtp(integration);
      const transport = createTransport({
        host: config.host,
        port: config.port,
        secure: config.secure,
        requireTLS: config.requireTls,
        auth: { user: config.username, pass: config.password },
        connectionTimeout: dto.timeoutMs,
        greetingTimeout: dto.timeoutMs,
        socketTimeout: dto.timeoutMs,
      });
      try {
        await transport.verify();
      } finally {
        transport.close();
      }
      return { mode: 'CONNECTION' };
    }
    if (kind === PlatformIntegrationKind.RESEND) {
      const config = this.asResend(integration);
      const recipient = dto.recipient?.trim();
      if (!recipient || !isEmail(recipient))
        throw new BadRequestException({
          code: 'RESEND_TEST_RECIPIENT_REQUIRED',
          message: 'A valid recipient is required for a Resend delivery test.',
        });

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), dto.timeoutMs);
      const idempotencyKey = `smartweb-resend-test-v1-${randomUUID()}`;
      try {
        const response = await fetch(`${RESEND_API_BASE_URL}/emails`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${config.apiKey}`,
            'content-type': 'application/json',
            'idempotency-key': idempotencyKey,
          },
          body: JSON.stringify({
            from: config.from,
            to: [recipient],
            subject: 'SmartWeb email delivery test',
            text: 'SmartWeb Resend integration test.',
            ...(config.replyTo ? { reply_to: config.replyTo } : {}),
          }),
          signal: controller.signal,
        });
        if (!response.ok) {
          const error = new Error('Resend rejected the delivery test.');
          error.name = `RESEND_HTTP_${response.status}`;
          throw error;
        }
        const declaredLength = Number(response.headers.get('content-length'));
        if (
          Number.isFinite(declaredLength) &&
          declaredLength > RESEND_RESPONSE_BODY_MAX_LENGTH
        ) {
          const error = new Error('Resend returned an invalid response.');
          error.name = 'RESEND_RESPONSE_INVALID';
          throw error;
        }
        const responseBody = await response.text();
        if (responseBody.length > RESEND_RESPONSE_BODY_MAX_LENGTH) {
          const error = new Error('Resend returned an invalid response.');
          error.name = 'RESEND_RESPONSE_INVALID';
          throw error;
        }
        let providerResponse: unknown;
        try {
          providerResponse = JSON.parse(responseBody);
        } catch {
          const error = new Error('Resend returned an invalid response.');
          error.name = 'RESEND_RESPONSE_INVALID';
          throw error;
        }
        const providerId =
          typeof providerResponse === 'object' &&
          providerResponse !== null &&
          'id' in providerResponse
            ? (providerResponse as { id?: unknown }).id
            : undefined;
        if (
          typeof providerId !== 'string' ||
          !providerId.trim() ||
          providerId.length > RESEND_PROVIDER_ID_MAX_LENGTH ||
          Array.from(providerId).some((character) => {
            const code = character.charCodeAt(0);
            return code < 32 || code === 127;
          })
        ) {
          const error = new Error('Resend returned an invalid response.');
          error.name = 'RESEND_RESPONSE_INVALID';
          throw error;
        }
      } finally {
        clearTimeout(timeout);
      }
      return {
        mode: 'DELIVERY',
        deliveryAttempted: true,
        accepted: true,
      };
    }
    if (this.isAiKind(kind)) {
      const config = this.asAi(integration);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), dto.timeoutMs);
      try {
        const response = await fetch(
          `${config.baseUrl}/models/${encodeURIComponent(dto.model ?? config.model)}`,
          {
            headers: { authorization: `Bearer ${config.apiKey}` },
            signal: controller.signal,
          },
        );
        if (!response.ok) throw new Error(`OPENAI_HTTP_${response.status}`);
      } finally {
        clearTimeout(timeout);
      }
      return { mode: 'CONNECTION' };
    }
    this.asGoogleOAuth(integration);
    return { mode: 'CONFIGURATION' };
  }

  private assertConfigured(
    kind: PlatformIntegrationKind,
    integration: {
      publicConfig: Prisma.JsonValue | null;
      credentialsCiphertext: string | null;
      credentialsIv: string | null;
      credentialsAuthTag: string | null;
    },
  ) {
    if (this.isAiKind(kind)) this.asAi(integration);
    else if (kind === PlatformIntegrationKind.SMTP) this.asSmtp(integration);
    else if (kind === PlatformIntegrationKind.RESEND)
      this.asResend(integration);
    else this.asGoogleOAuth(integration);
  }

  private assertResendActivationConfigured(integration: {
    kind?: PlatformIntegrationKind;
    publicConfig: Prisma.JsonValue | null;
    credentialsCiphertext: string | null;
    credentialsIv: string | null;
    credentialsAuthTag: string | null;
    lastValidatedAt: Date | null;
    lastErrorCode: string | null;
  }) {
    if (!this.asResend(integration).webhookSecret)
      this.notConfigured(PlatformIntegrationKind.RESEND);
    if (!integration.lastValidatedAt || integration.lastErrorCode)
      throw new BadRequestException({
        code: 'PLATFORM_INTEGRATION_VALIDATION_REQUIRED',
        message:
          'A successful Resend delivery test is required after the latest configuration change.',
      });
  }

  private isUniqueConflict(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: unknown }).code === 'P2002'
    );
  }

  private asAi(integration: {
    kind?: PlatformIntegrationKind;
    publicConfig: Prisma.JsonValue | null;
    credentialsCiphertext: string | null;
    credentialsIv: string | null;
    credentialsAuthTag: string | null;
  }): AiRuntimeConfig {
    const kind =
      integration.kind === PlatformIntegrationKind.GROQ
        ? PlatformIntegrationKind.GROQ
        : PlatformIntegrationKind.OPENAI;
    const credentials = this.vault.decrypt(
      `platform-integration:${kind}`,
      integration,
    );
    const config = this.configObject(integration.publicConfig);
    if (!credentials?.apiKey || typeof config.model !== 'string')
      this.notConfigured(kind);
    return {
      provider:
        kind === PlatformIntegrationKind.GROQ
          ? PlatformIntegrationKind.GROQ
          : PlatformIntegrationKind.OPENAI,
      apiStyle:
        kind === PlatformIntegrationKind.GROQ
          ? 'CHAT_COMPLETIONS'
          : 'RESPONSES',
      baseUrl:
        kind === PlatformIntegrationKind.GROQ
          ? 'https://api.groq.com/openai/v1'
          : 'https://api.openai.com/v1',
      apiKey: credentials.apiKey,
      model: config.model,
      dailyRequestLimit:
        typeof config.dailyRequestLimit === 'number'
          ? config.dailyRequestLimit
          : 100,
      maxOutputTokens:
        typeof config.maxOutputTokens === 'number'
          ? config.maxOutputTokens
          : 6000,
      ...(typeof config.instructions === 'string'
        ? { instructions: config.instructions }
        : {}),
    };
  }

  private asSmtp(integration: {
    kind?: PlatformIntegrationKind;
    configurationVersion?: number;
    publicConfig: Prisma.JsonValue | null;
    credentialsCiphertext: string | null;
    credentialsIv: string | null;
    credentialsAuthTag: string | null;
  }): SmtpRuntimeConfig {
    const credentials = this.vault.decrypt(
      `platform-integration:${integration.kind ?? PlatformIntegrationKind.SMTP}`,
      integration,
    );
    const config = this.configObject(integration.publicConfig);
    if (
      !credentials?.username ||
      !credentials.password ||
      typeof config.host !== 'string' ||
      typeof config.port !== 'number' ||
      typeof config.from !== 'string'
    )
      this.notConfigured(PlatformIntegrationKind.SMTP);
    return {
      configurationVersion: integration.configurationVersion ?? 1,
      host: config.host,
      port: config.port,
      secure: config.secure === true,
      requireTls: config.requireTls === true,
      from: config.from,
      username: credentials.username,
      password: credentials.password,
    };
  }

  private asResend(integration: {
    kind?: PlatformIntegrationKind;
    configurationVersion?: number;
    publicConfig: Prisma.JsonValue | null;
    credentialsCiphertext: string | null;
    credentialsIv: string | null;
    credentialsAuthTag: string | null;
  }): ResendRuntimeConfig {
    const credentials = this.vault.decrypt(
      `platform-integration:${integration.kind ?? PlatformIntegrationKind.RESEND}`,
      integration,
    );
    const config = this.configObject(integration.publicConfig);
    const apiKey = credentials?.apiKey?.trim();
    const webhookSecret = credentials?.webhookSecret?.trim();
    if (
      !apiKey ||
      !this.isValidResendApiKey(apiKey) ||
      (webhookSecret !== undefined &&
        !this.isValidResendWebhookSecret(webhookSecret)) ||
      typeof config.from !== 'string'
    )
      this.notConfigured(PlatformIntegrationKind.RESEND);
    return {
      provider: 'RESEND',
      configurationVersion: integration.configurationVersion ?? 1,
      from: config.from,
      apiKey,
      ...(typeof config.replyTo === 'string'
        ? { replyTo: config.replyTo }
        : {}),
      ...(webhookSecret ? { webhookSecret } : {}),
    };
  }

  private asGoogleOAuth(integration: {
    kind?: PlatformIntegrationKind;
    publicConfig: Prisma.JsonValue | null;
    credentialsCiphertext: string | null;
    credentialsIv: string | null;
    credentialsAuthTag: string | null;
  }): GoogleOAuthRuntimeConfig {
    const credentials = this.vault.decrypt(
      `platform-integration:${integration.kind ?? PlatformIntegrationKind.GOOGLE_OAUTH}`,
      integration,
    );
    const config = this.configObject(integration.publicConfig);
    if (
      !credentials?.clientSecret ||
      typeof config.clientId !== 'string' ||
      typeof config.callbackUrl !== 'string'
    )
      this.notConfigured(PlatformIntegrationKind.GOOGLE_OAUTH);
    return {
      clientId: config.clientId,
      clientSecret: credentials.clientSecret,
      callbackUrl: config.callbackUrl,
      stateTtlSeconds:
        typeof config.stateTtlSeconds === 'number'
          ? config.stateTtlSeconds
          : 600,
    };
  }

  private mergeCredentials(
    kind: PlatformIntegrationKind,
    current: Record<string, string>,
    input?: Record<string, string>,
  ) {
    if (!input) return current;
    const allowed = this.allowedCredentialKeys(kind);
    for (const [key, value] of Object.entries(input)) {
      if (!allowed.includes(key) || typeof value !== 'string' || !value.trim())
        throw new BadRequestException({
          code: 'INTEGRATION_CREDENTIAL_INVALID',
          message: `Credential ${key} is not valid for ${kind}.`,
        });
    }
    const normalizedInput = Object.fromEntries(
      Object.entries(input).map(([key, value]) => [key, value.trim()]),
    );
    const merged = { ...current, ...normalizedInput };
    const nextWebhookSecret = normalizedInput.webhookSecret;
    const currentWebhookSecret = current.webhookSecret?.trim();
    if (
      kind === PlatformIntegrationKind.RESEND &&
      nextWebhookSecret &&
      currentWebhookSecret &&
      nextWebhookSecret !== currentWebhookSecret &&
      this.isValidResendWebhookSecret(currentWebhookSecret)
    ) {
      merged.previousWebhookSecret = currentWebhookSecret;
      merged.previousWebhookSecretExpiresAt = new Date(
        Date.now() + RESEND_WEBHOOK_SECRET_OVERLAP_MS,
      ).toISOString();
    }
    return merged;
  }

  private validateCredentialFormats(
    kind: PlatformIntegrationKind,
    credentials: Record<string, string>,
  ) {
    if (kind !== PlatformIntegrationKind.RESEND) return;
    if (
      credentials.apiKey !== undefined &&
      !this.isValidResendApiKey(credentials.apiKey)
    )
      this.credentialError(kind, 'apiKey');
    if (
      credentials.webhookSecret !== undefined &&
      !this.isValidResendWebhookSecret(credentials.webhookSecret)
    )
      this.credentialError(kind, 'webhookSecret');
  }

  private isValidResendApiKey(value: string): boolean {
    return value.length <= 512 && /^re_[A-Za-z0-9_-]{16,}$/.test(value);
  }

  private isValidResendWebhookSecret(value: string): boolean {
    return value.length <= 512 && /^whsec_[A-Za-z0-9+/=_-]{16,}$/.test(value);
  }

  private sameResendPublicConfig(
    currentValue: Prisma.JsonValue | null,
    next: IntegrationConfig,
  ): boolean {
    const current = this.configObject(currentValue);
    return (
      current.from === next.from &&
      current.replyTo === next.replyTo &&
      Object.keys(current).every((key) => key === 'from' || key === 'replyTo')
    );
  }

  private sameSmtpPublicConfig(
    currentValue: Prisma.JsonValue | null,
    next: IntegrationConfig,
  ): boolean {
    const current = this.configObject(currentValue);
    return (
      current.host === next.host &&
      current.port === next.port &&
      current.from === next.from &&
      current.secure === next.secure &&
      current.requireTls === next.requireTls &&
      Object.keys(current).every((key) =>
        ['host', 'port', 'from', 'secure', 'requireTls'].includes(key),
      )
    );
  }

  private validatePublicConfig(
    kind: PlatformIntegrationKind,
    input: Record<string, unknown>,
  ): IntegrationConfig {
    if (this.isAiKind(kind)) {
      if (typeof input.model !== 'string' || !input.model.trim())
        this.configError(kind, 'model');
      if (
        input.instructions !== undefined &&
        (typeof input.instructions !== 'string' ||
          input.instructions.length > 12000)
      )
        this.configError(kind, 'instructions');
      const dailyRequestLimit = input.dailyRequestLimit ?? 100;
      const maxOutputTokens = input.maxOutputTokens ?? 6000;
      if (
        !Number.isInteger(dailyRequestLimit) ||
        (dailyRequestLimit as number) < 1 ||
        (dailyRequestLimit as number) > 10000
      )
        this.configError(kind, 'dailyRequestLimit');
      if (
        !Number.isInteger(maxOutputTokens) ||
        (maxOutputTokens as number) < 500 ||
        (maxOutputTokens as number) > 32000
      )
        this.configError(kind, 'maxOutputTokens');
      return {
        model: input.model.trim(),
        dailyRequestLimit,
        maxOutputTokens,
        ...(typeof input.instructions === 'string'
          ? { instructions: input.instructions.trim() }
          : {}),
      };
    }
    if (kind === PlatformIntegrationKind.RESEND) {
      const allowed = new Set(['from', 'replyTo']);
      if (Object.keys(input).some((key) => !allowed.has(key)))
        this.configError(kind, 'only from and replyTo are supported');
      const from = this.mailbox(kind, input.from, 'from');
      const replyTo =
        input.replyTo === undefined
          ? undefined
          : this.mailbox(kind, input.replyTo, 'replyTo');
      return {
        from,
        ...(replyTo ? { replyTo } : {}),
      };
    }
    if (kind === PlatformIntegrationKind.SMTP) {
      if (
        typeof input.host !== 'string' ||
        !input.host.trim() ||
        !Number.isInteger(input.port) ||
        (input.port as number) < 1 ||
        (input.port as number) > 65535 ||
        typeof input.from !== 'string'
      )
        this.configError(kind, 'host, port, from');
      if (input.secure !== undefined && typeof input.secure !== 'boolean')
        this.configError(kind, 'secure');
      if (
        input.requireTls !== undefined &&
        typeof input.requireTls !== 'boolean'
      )
        this.configError(kind, 'requireTls');
      return {
        host: input.host.trim(),
        port: input.port,
        from: this.mailbox(kind, input.from, 'from'),
        secure: input.secure === true,
        requireTls: input.requireTls === true,
      };
    }
    if (
      typeof input.clientId !== 'string' ||
      !input.clientId.trim() ||
      typeof input.callbackUrl !== 'string'
    )
      this.configError(kind, 'clientId, callbackUrl');
    const callback = new URL(input.callbackUrl);
    if (callback.protocol !== 'https:' && callback.hostname !== 'localhost')
      this.configError(kind, 'callbackUrl HTTPS');
    if (!callback.pathname.endsWith('/auth/google/callback'))
      this.configError(kind, 'callbackUrl path');
    const stateTtlSeconds =
      input.stateTtlSeconds === undefined ? 600 : input.stateTtlSeconds;
    if (
      !Number.isInteger(stateTtlSeconds) ||
      (stateTtlSeconds as number) < 60 ||
      (stateTtlSeconds as number) > 1800
    )
      this.configError(kind, 'stateTtlSeconds');
    return {
      clientId: input.clientId.trim(),
      callbackUrl: callback.toString(),
      stateTtlSeconds,
    };
  }

  private configObject(value: Prisma.JsonValue | null): IntegrationConfig {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value
      : {};
  }

  private mailbox(
    kind: PlatformIntegrationKind,
    value: unknown,
    field: string,
  ): string {
    if (typeof value !== 'string') this.configError(kind, field);
    const normalized = value.trim();
    if (
      !normalized ||
      normalized.length > 512 ||
      Array.from(normalized).some((character) => {
        const code = character.charCodeAt(0);
        return code < 32 || code === 127;
      }) ||
      /[,;]/.test(normalized)
    )
      this.configError(kind, field);

    let address = normalized;
    if (normalized.includes('<') || normalized.includes('>')) {
      const displayAddress = normalized.match(
        /^(?:"(?:[^"\\]|\\.)*"|[^"<>]+)\s*<([^<>]+)>$/,
      );
      if (!displayAddress) this.configError(kind, field);
      address = displayAddress[1].trim();
    }
    if (address.length > 254 || !isEmail(address))
      this.configError(kind, field);
    return normalized;
  }

  private allowedCredentialKeys(kind: PlatformIntegrationKind): string[] {
    return this.isAiKind(kind)
      ? ['apiKey']
      : kind === PlatformIntegrationKind.SMTP
        ? ['username', 'password']
        : kind === PlatformIntegrationKind.RESEND
          ? ['apiKey', 'webhookSecret']
          : ['clientSecret'];
  }

  private isMailDeliveryKind(kind: PlatformIntegrationKind): boolean {
    return (
      kind === PlatformIntegrationKind.SMTP ||
      kind === PlatformIntegrationKind.RESEND
    );
  }

  private isAiKind(kind: PlatformIntegrationKind | undefined): boolean {
    return (
      kind === PlatformIntegrationKind.OPENAI ||
      kind === PlatformIntegrationKind.GROQ
    );
  }
  private kind(value: string): PlatformIntegrationKind {
    const kind = value.toUpperCase() as PlatformIntegrationKind;
    if (!Object.values(PlatformIntegrationKind).includes(kind))
      throw new BadRequestException({
        code: 'PLATFORM_INTEGRATION_KIND_INVALID',
        message: 'Unsupported platform integration kind.',
      });
    return kind;
  }
  private async find(kind: PlatformIntegrationKind) {
    const integration = await this.prisma.platformIntegration.findUnique({
      where: { kind },
    });
    if (!integration)
      throw new NotFoundException({
        code: 'PLATFORM_INTEGRATION_NOT_FOUND',
        message: 'Platform integration is not configured.',
      });
    return integration;
  }
  private async active(kind: PlatformIntegrationKind) {
    return this.prisma.platformIntegration.findFirst({
      where: { kind, status: PlatformIntegrationStatus.ACTIVE },
    });
  }
  private notConfigured(kind: PlatformIntegrationKind): never {
    throw new ServiceUnavailableException({
      code: 'PLATFORM_INTEGRATION_NOT_CONFIGURED',
      message: `${kind} integration is not configured.`,
    });
  }
  private configError(kind: PlatformIntegrationKind, fields: string): never {
    throw new BadRequestException({
      code: 'PLATFORM_INTEGRATION_CONFIG_INVALID',
      message: `${kind} configuration is invalid: ${fields}.`,
    });
  }
  private credentialError(kind: PlatformIntegrationKind, field: string): never {
    throw new BadRequestException({
      code: 'INTEGRATION_CREDENTIAL_INVALID',
      message: `Credential ${field} is not valid for ${kind}.`,
    });
  }
  private versionConflict(): never {
    throw new ConflictException({
      code: 'PLATFORM_INTEGRATION_VERSION_CONFLICT',
      message: 'Integration changed after the client loaded it.',
    });
  }
  private map(item: {
    id: string;
    kind: PlatformIntegrationKind;
    displayName: string;
    status: PlatformIntegrationStatus;
    activeSlot: string | null;
    publicConfig: Prisma.JsonValue | null;
    credentialsCiphertext: string | null;
    credentialsIv: string | null;
    credentialsAuthTag: string | null;
    credentialMask: string | null;
    credentialFingerprint: string | null;
    credentialVersion: number;
    version: number;
    lastValidatedAt: Date | null;
    lastErrorCode: string | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    const expectedCredentialFields = this.allowedCredentialKeys(item.kind);
    const credentials = this.vault.decrypt(
      `platform-integration:${item.kind}`,
      item,
    );
    const credentialStatus = Object.fromEntries(
      expectedCredentialFields.map((field) => [
        field,
        Boolean(credentials?.[field]?.trim()),
      ]),
    );
    return {
      id: item.id,
      kind: item.kind,
      displayName: item.displayName,
      status: item.status,
      activeSlot: item.activeSlot,
      publicConfig: item.publicConfig,
      credentialsConfigured: Boolean(item.credentialFingerprint),
      configuredCredentialFields: expectedCredentialFields.filter(
        (field) => credentialStatus[field],
      ),
      credentialStatus,
      credentialMask: item.credentialMask,
      credentialVersion: item.credentialVersion,
      version: item.version,
      lastValidatedAt: item.lastValidatedAt,
      lastErrorCode: item.lastErrorCode,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    };
  }
  private async audit(
    tx: Prisma.TransactionClient,
    actorId: string,
    action: string,
    resourceId: string,
    newValue: Record<string, unknown>,
  ) {
    await tx.auditLog.create({
      data: {
        userId: actorId,
        action,
        resource: 'PlatformIntegration',
        resourceId,
        ipAddress: this.context.get()?.ip,
        status: 'SUCCESS',
        newValue: newValue as Prisma.InputJsonValue,
      },
    });
  }
  private response(
    lang: string,
    messageKey: TranslationKey,
    data: Record<string, unknown>,
  ) {
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey,
      data,
    });
  }
}
