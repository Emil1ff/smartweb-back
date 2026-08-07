import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  PlatformIntegrationKind,
  PlatformIntegrationStatus,
  Prisma,
} from '@prisma/client';
import { createTransport } from 'nodemailer';
import { ConfigService } from '@nestjs/config';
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
  host: string;
  port: number;
  secure: boolean;
  requireTls: boolean;
  from: string;
  username: string;
  password: string;
};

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
    const current = await this.prisma.platformIntegration.findUnique({
      where: { kind },
    });
    if (current && dto.version && dto.version !== current.version)
      this.versionConflict();
    const publicConfig = this.validatePublicConfig(
      kind,
      dto.publicConfig ?? {},
    );
    const mergedCredentials = this.mergeCredentials(
      kind,
      current,
      dto.credentials,
    );
    const credentialData = dto.credentials
      ? this.vault.encrypt(`platform-integration:${kind}`, mergedCredentials)
      : {};

    const integration = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.platformIntegration.upsert({
        where: { kind },
        create: {
          kind,
          displayName: dto.displayName.trim(),
          publicConfig: publicConfig as Prisma.InputJsonValue,
          ...credentialData,
          createdBy: actor.id,
          updatedBy: actor.id,
        },
        update: {
          displayName: dto.displayName.trim(),
          publicConfig: publicConfig as Prisma.InputJsonValue,
          ...credentialData,
          ...(Object.keys(credentialData).length
            ? { credentialVersion: { increment: 1 } }
            : {}),
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });
      await this.audit(
        tx,
        actor.id,
        'PLATFORM_INTEGRATION_CONFIGURED',
        saved.id,
        {
          kind,
          credentialsChanged: Boolean(dto.credentials),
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
    try {
      await this.verify(kind, integration, dto);
      const saved = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.platformIntegration.update({
          where: { id: integration.id },
          data: {
            lastValidatedAt: new Date(),
            lastErrorCode: null,
            updatedBy: actor.id,
          },
        });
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
        validation: { ok: true },
      });
    } catch (error) {
      const errorCode =
        error instanceof Error ? error.name : 'INTEGRATION_TEST_FAILED';
      const saved = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.platformIntegration.update({
          where: { id: integration.id },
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
    const integration = await this.active(PlatformIntegrationKind.SMTP);
    if (integration) {
      const credentials = this.vault.decrypt(
        `platform-integration:${integration.kind}`,
        integration,
      );
      const config = this.configObject(integration.publicConfig);
      if (
        credentials?.username &&
        credentials.password &&
        typeof config.host === 'string' &&
        typeof config.port === 'number' &&
        typeof config.from === 'string'
      )
        return {
          host: config.host,
          port: config.port,
          secure: config.secure === true,
          requireTls: config.requireTls === true,
          from: config.from,
          username: credentials.username,
          password: credentials.password,
        };
    }
    const host = this.config.get<string>('SMTP_HOST');
    if (this.config.get<string>('SMTP_ENABLED', 'false') !== 'true' || !host)
      return undefined;
    return {
      host,
      port: Number(this.config.get<string>('SMTP_PORT', '587')),
      secure: this.config.get<string>('SMTP_SECURE', 'false') === 'true',
      requireTls:
        this.config.get<string>('SMTP_REQUIRE_TLS', 'false') === 'true',
      from: this.config.get<string>('SMTP_FROM', 'no-reply@smartweb.local'),
      username: this.config.getOrThrow<string>('SMTP_USER'),
      password: this.config.getOrThrow<string>('SMTP_PASSWORD'),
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
    if (active) this.assertConfigured(kind, current);
    const integration = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.platformIntegration.update({
        where: { id: current.id },
        data: {
          status: active
            ? PlatformIntegrationStatus.ACTIVE
            : PlatformIntegrationStatus.DISABLED,
          lastErrorCode: null,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });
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
    });
    return this.response(lang, 'billing.provider.saved', {
      integration: this.map(integration),
    });
  }

  private async verify(
    kind: PlatformIntegrationKind,
    integration: {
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
      return;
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
      return;
    }
    this.asGoogleOAuth(integration);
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
    else this.asGoogleOAuth(integration);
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
      host: config.host,
      port: config.port,
      secure: config.secure === true,
      requireTls: config.requireTls === true,
      from: config.from,
      username: credentials.username,
      password: credentials.password,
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
    current: {
      credentialsCiphertext: string | null;
      credentialsIv: string | null;
      credentialsAuthTag: string | null;
    } | null,
    input?: Record<string, string>,
  ) {
    if (!input)
      return current
        ? (this.vault.decrypt(`platform-integration:${kind}`, current) ?? {})
        : {};
    const allowed = this.allowedCredentialKeys(kind);
    for (const [key, value] of Object.entries(input)) {
      if (!allowed.includes(key) || typeof value !== 'string' || !value.trim())
        throw new BadRequestException({
          code: 'INTEGRATION_CREDENTIAL_INVALID',
          message: `Credential ${key} is not valid for ${kind}.`,
        });
    }
    return {
      ...(current
        ? this.vault.decrypt(`platform-integration:${kind}`, current)
        : {}),
      ...input,
    };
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
    if (kind === PlatformIntegrationKind.SMTP) {
      if (
        typeof input.host !== 'string' ||
        !input.host.trim() ||
        !Number.isInteger(input.port) ||
        (input.port as number) < 1 ||
        (input.port as number) > 65535 ||
        typeof input.from !== 'string' ||
        !input.from.includes('@')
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
        from: input.from.trim(),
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
  private allowedCredentialKeys(kind: PlatformIntegrationKind): string[] {
    return this.isAiKind(kind)
      ? ['apiKey']
      : kind === PlatformIntegrationKind.SMTP
        ? ['username', 'password']
        : ['clientSecret'];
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
    publicConfig: Prisma.JsonValue | null;
    credentialMask: string | null;
    credentialFingerprint: string | null;
    credentialVersion: number;
    version: number;
    lastValidatedAt: Date | null;
    lastErrorCode: string | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: item.id,
      kind: item.kind,
      displayName: item.displayName,
      status: item.status,
      publicConfig: item.publicConfig,
      credentialsConfigured: Boolean(item.credentialFingerprint),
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
