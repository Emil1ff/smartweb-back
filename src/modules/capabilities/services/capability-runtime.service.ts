import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApplicationAccessMode,
  ApplicationCapabilityStatus,
  ApplicationPanelMode,
  ApplicationPanelSurfaceType,
  ApplicationStatus,
  Prisma,
} from '@prisma/client';
import {
  buildLocalizedResponse,
  resolveLanguage,
  type TranslationKey,
} from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationRuntimePolicyService } from '@/modules/application-access/policies/application-runtime-policy.service';
import { CapabilityRuntimeQueryDto } from '@/modules/capabilities/dto/application-capability.dto';
import { CapabilityRegistryService } from '@/modules/capabilities/services/capability-registry.service';

const runtimeInclude = {
  panelBindings: {
    include: {
      panel: {
        include: {
          audienceRoles: {
            select: { roleId: true },
          },
        },
      },
    },
  },
  roleBindings: {
    select: {
      roleId: true,
      scope: true,
    },
  },
} as const;

type RuntimeScope = Awaited<
  ReturnType<ApplicationRuntimePolicyService['resolve']>
>;
type RuntimeCapability = Prisma.ApplicationCapabilityGetPayload<{
  include: typeof runtimeInclude;
}>;

@Injectable()
export class CapabilityRuntimeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runtimePolicy: ApplicationRuntimePolicyService,
    private readonly registry: CapabilityRegistryService,
  ) {}

  async manifest(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    query: CapabilityRuntimeQueryDto,
  ) {
    const data = await this.resolveManifestData(
      lang,
      actor,
      applicationId,
      query,
    );
    return this.response(lang, 'capabilities.runtime.retrieved', data);
  }

  async resolveManifestData(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    query: CapabilityRuntimeQueryDto,
  ) {
    const scope = await this.scope(actor, applicationId);
    const capabilities = await this.effective(scope, applicationId, query);
    const manifests = await Promise.all(
      capabilities.map(async (capability) => {
        const definition = this.registry.definition(capability.capabilityKey);
        if (!definition || !definition.providerRegistered) return undefined;
        const presentedDefinition = this.registry.present(definition, lang);
        const provider = this.registry.provider(capability.capabilityKey);
        const providerManifest = provider?.manifest
          ? await provider.manifest({
              applicationId,
              installationId: capability.id,
              actorId: actor.id,
              panelId: query.panelId,
              config: this.record(capability.config),
            })
          : {};
        return {
          id: capability.id,
          key: capability.capabilityKey,
          displayName: capability.displayName ?? presentedDefinition.name,
          version: capability.manifestVersion,
          definition: presentedDefinition,
          audienceScopes: [
            ...new Set(
              capability.roleBindings
                .filter(
                  ({ roleId }) =>
                    scope.isOwner || scope.roleIds.includes(roleId),
                )
                .map(({ scope: audience }) => audience),
            ),
          ],
          panelIds: capability.panelBindings.map(({ panelId }) => panelId),
          manifest: providerManifest,
        };
      }),
    );
    const items = manifests.filter((item): item is NonNullable<typeof item> =>
      Boolean(item),
    );
    return {
      capabilities: items,
      total: items.length,
      applicationId,
      panelId: query.panelId ?? null,
    };
  }

  async bootstrap(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    capabilityKey: string,
    query: CapabilityRuntimeQueryDto,
  ) {
    const scope = await this.scope(actor, applicationId);
    const capabilities = await this.effective(scope, applicationId, query);
    const capability = capabilities.find(
      ({ capabilityKey: key }) => key === capabilityKey,
    );
    if (!capability) this.missing();
    const definition = this.registry.definition(capabilityKey);
    const provider = this.registry.provider(capabilityKey);
    if (!definition || !provider?.bootstrap)
      throw new ConflictException({
        code: 'CAPABILITY_BOOTSTRAP_UNSUPPORTED',
        message:
          'This capability does not expose an interactive runtime bootstrap.',
      });
    const bootstrap = await provider.bootstrap({
      applicationId,
      installationId: capability.id,
      actorId: actor.id,
      panelId: query.panelId,
      config: this.record(capability.config),
    });
    const presentedDefinition = this.registry.present(definition, lang);
    return this.response(lang, 'capabilities.runtime.bootstrap.retrieved', {
      capability: {
        id: capability.id,
        key: capability.capabilityKey,
        displayName: capability.displayName ?? presentedDefinition.name,
        version: capability.manifestVersion,
        definition: presentedDefinition,
      },
      bootstrap,
    });
  }

  async requireActive(
    actor: AuthenticatedUser,
    applicationId: string,
    capabilityKey: string,
    query: CapabilityRuntimeQueryDto,
  ) {
    const scope = await this.scope(actor, applicationId);
    const capabilities = await this.effective(scope, applicationId, query);
    const capability = capabilities.find(
      ({ capabilityKey: key }) => key === capabilityKey,
    );
    if (!capability) this.missing();
    return capability;
  }

  private async scope(
    actor: AuthenticatedUser,
    applicationId: string,
  ): Promise<RuntimeScope> {
    const scope = await this.runtimePolicy.resolve(actor, applicationId);
    if (
      scope.application.status !== ApplicationStatus.ACTIVE ||
      scope.application.publishedVersion < 1
    )
      this.missing();
    return scope;
  }

  private async effective(
    scope: RuntimeScope,
    applicationId: string,
    query: CapabilityRuntimeQueryDto,
  ) {
    const capabilities = await this.prisma.applicationCapability.findMany({
      where: {
        applicationId,
        status: ApplicationCapabilityStatus.ACTIVE,
      },
      include: runtimeInclude,
      orderBy: [{ installedAt: 'asc' }, { id: 'asc' }],
    });
    return capabilities.filter(
      (capability) =>
        this.panelAllows(scope, capability, query.panelId) &&
        this.roleAllows(scope, capability),
    );
  }

  private panelAllows(
    scope: RuntimeScope,
    capability: RuntimeCapability,
    panelId: string | undefined,
  ) {
    return capability.panelBindings.some(({ panel }) => {
      if (
        !panel.isActive ||
        panel.surfaceType !== ApplicationPanelSurfaceType.DASHBOARD ||
        (panelId && panel.id !== panelId)
      )
        return false;
      if (scope.isOwner) return true;
      if (
        scope.application.accessMode !== ApplicationAccessMode.RBAC ||
        scope.application.panelMode !== ApplicationPanelMode.MULTIPLE
      )
        return true;
      const roleIds = new Set(scope.roleIds);
      return panel.audienceRoles.some(({ roleId }) => roleIds.has(roleId));
    });
  }

  private roleAllows(scope: RuntimeScope, capability: RuntimeCapability) {
    if (scope.isOwner) return true;
    if (scope.application.accessMode !== ApplicationAccessMode.RBAC)
      return true;
    const roleIds = new Set(scope.roleIds);
    return capability.roleBindings.some(({ roleId }) => roleIds.has(roleId));
  }

  private record(value: Prisma.JsonValue): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value
      : {};
  }

  private missing(): never {
    throw new NotFoundException({
      code: 'APPLICATION_CAPABILITY_RUNTIME_NOT_FOUND',
      message: 'Application capability runtime was not found.',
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
      service: 'capability-runtime',
      domain: 'application-capabilities',
    });
  }
}
