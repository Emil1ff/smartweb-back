import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PlatformCapabilityPolicyStatus } from '@prisma/client';
import {
  buildLocalizedResponse,
  resolveLanguage,
  type TranslationKey,
} from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  PlatformCapabilityPolicyVersionDto,
  UpsertPlatformCapabilityPolicyDto,
} from '@/modules/capabilities/dto/platform-capability-policy.dto';
import { CapabilityRegistryService } from '@/modules/capabilities/services/capability-registry.service';

@Injectable()
export class PlatformCapabilitiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: CapabilityRegistryService,
  ) {}

  async list(lang: string) {
    const policies = await this.prisma.platformCapabilityPolicy.findMany();
    const byKey = new Map(policies.map((row) => [row.capabilityKey, row]));
    const items = this.registry
      .seeds()
      .filter((item) => item.availability !== 'CORE')
      .map((seed) => {
        const definition = this.registry.definition(seed.key)!;
        const policy = byKey.get(seed.key);
        return {
          key: definition.key,
          name: this.registry.present(definition, lang).name,
          description: this.registry.present(definition, lang).description,
          category: definition.category,
          availability: definition.availability,
          providerRegistered: definition.providerRegistered,
          installable: definition.installable,
          platformEnabled: definition.platformEnabled,
          policy: policy
            ? {
                status: policy.status,
                reason: policy.reason,
                version: policy.version,
                updatedAt: policy.updatedAt,
                updatedBy: policy.updatedBy,
              }
            : {
                status: PlatformCapabilityPolicyStatus.ENABLED,
                reason: null,
                version: 0,
                updatedAt: null,
                updatedBy: null,
              },
        };
      })
      .sort((a, b) => a.key.localeCompare(b.key));

    return this.success(lang, 'platform.capabilities.retrieved', {
      items,
      total: items.length,
    });
  }

  async upsert(
    lang: string,
    actor: AuthenticatedUser,
    capabilityKey: string,
    dto: UpsertPlatformCapabilityPolicyDto,
  ) {
    const definition = this.requireGovernable(capabilityKey);
    const current = await this.prisma.platformCapabilityPolicy.findUnique({
      where: { capabilityKey: definition.key },
    });
    if (current && dto.version !== undefined && dto.version !== current.version)
      this.versionConflict();

    const row = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.platformCapabilityPolicy.upsert({
        where: { capabilityKey: definition.key },
        create: {
          capabilityKey: definition.key,
          status: dto.status,
          reason: dto.reason?.trim() || null,
          updatedBy: actor.id,
        },
        update: {
          status: dto.status,
          reason:
            dto.reason === undefined
              ? (current?.reason ?? null)
              : dto.reason.trim() || null,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });
      await tx.outboxEvent.create({
        data: {
          eventType: 'platform.capability.policy.updated.v1',
          aggregateType: 'PlatformCapabilityPolicy',
          aggregateId: saved.id,
          payload: {
            capabilityKey: saved.capabilityKey,
            status: saved.status,
            actorId: actor.id,
          },
        },
      });
      return saved;
    });

    this.registry.setPlatformDisabled(
      definition.key,
      row.status === PlatformCapabilityPolicyStatus.DISABLED,
    );

    return this.success(lang, 'platform.capabilities.updated', {
      capability: this.presentItem(definition.key, lang, row),
    });
  }

  async enable(
    lang: string,
    actor: AuthenticatedUser,
    capabilityKey: string,
    dto: PlatformCapabilityPolicyVersionDto,
  ) {
    return this.upsert(lang, actor, capabilityKey, {
      status: PlatformCapabilityPolicyStatus.ENABLED,
      reason: dto.reason,
      version: dto.version,
    });
  }

  async disable(
    lang: string,
    actor: AuthenticatedUser,
    capabilityKey: string,
    dto: PlatformCapabilityPolicyVersionDto,
  ) {
    return this.upsert(lang, actor, capabilityKey, {
      status: PlatformCapabilityPolicyStatus.DISABLED,
      reason: dto.reason,
      version: dto.version,
    });
  }

  private requireGovernable(capabilityKey: string) {
    const definition = this.registry.definition(capabilityKey);
    if (!definition)
      throw new NotFoundException({
        code: 'CAPABILITY_NOT_FOUND',
        message: 'Capability catalog item was not found.',
      });
    if (definition.availability === 'CORE')
      throw new BadRequestException({
        code: 'CAPABILITY_CORE_NOT_GOVERNABLE',
        message: 'CORE capabilities cannot be disabled by platform policy.',
      });
    return definition;
  }

  private presentItem(
    capabilityKey: string,
    lang: string,
    policy: {
      status: PlatformCapabilityPolicyStatus;
      reason: string | null;
      version: number;
      updatedAt: Date;
      updatedBy: string | null;
    },
  ) {
    const definition = this.registry.definition(capabilityKey)!;
    const presented = this.registry.present(definition, lang);
    return {
      key: definition.key,
      name: presented.name,
      description: presented.description,
      category: definition.category,
      availability: definition.availability,
      providerRegistered: definition.providerRegistered,
      installable: definition.installable,
      platformEnabled: definition.platformEnabled,
      policy: {
        status: policy.status,
        reason: policy.reason,
        version: policy.version,
        updatedAt: policy.updatedAt,
        updatedBy: policy.updatedBy,
      },
    };
  }

  private versionConflict(): never {
    throw new ConflictException({
      code: 'PLATFORM_CAPABILITY_POLICY_VERSION_CONFLICT',
      message:
        'Platform capability policy was updated elsewhere. Refresh and retry.',
    });
  }

  private success(
    lang: string,
    key: TranslationKey,
    data?: Record<string, unknown>,
  ) {
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: key,
      data,
      service: 'capabilities-service',
      domain: 'platform-capabilities',
    });
  }
}
