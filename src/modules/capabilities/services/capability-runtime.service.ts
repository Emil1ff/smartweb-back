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
  PlatformCapabilityPolicyStatus,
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
import type {
  PublishedCapabilityManifest,
  PublishedSnapshot,
  PublishedUiSnapshot,
} from '@/modules/publishing/services/publishing-compiler.service';
import {
  publishedCapabilityManifest,
  publishedUiSnapshot,
} from '@/modules/publishing/services/published-release';

type RuntimeScope = Awaited<
  ReturnType<ApplicationRuntimePolicyService['resolve']>
>;
type ReleasedCapability =
  PublishedCapabilityManifest['capabilities'][number] & {
    capabilityKey: string;
    manifestVersion: number;
  };
type ReleasedPanel = PublishedUiSnapshot['content']['panels'][number];
export type PinnedCapabilityRelease = {
  version: number;
  capabilities: PublishedSnapshot['capabilities'];
  panels: PublishedSnapshot['panels'];
};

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
    pinnedRelease?: PinnedCapabilityRelease,
  ) {
    const scope = await this.scope(actor, applicationId);
    const capabilities = await this.effective(
      scope,
      applicationId,
      query,
      pinnedRelease,
    );
    const manifests = await Promise.all(
      capabilities.map(async (capability) => {
        const definition = this.registry.definition(capability.capabilityKey);
        if (!definition || !definition.providerRegistered) return undefined;
        const presentedDefinition = this.registry.present(
          { ...definition, platformEnabled: true },
          lang,
        );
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
          panelIds: capability.panelIds,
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
    const presentedDefinition = this.registry.present(
      { ...definition, platformEnabled: true },
      lang,
    );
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
    pinnedRelease?: PinnedCapabilityRelease,
  ) {
    // The release manifest is immutable application configuration. Platform
    // policy remains an authoritative request-time kill switch and is never
    // taken from the release or an in-memory catalog projection.
    const [release, activeInstallations, disabledPolicies] = await Promise.all([
      pinnedRelease
        ? Promise.resolve(pinnedRelease)
        : this.release(applicationId, scope.application.publishedVersion),
      this.prisma.applicationCapability.findMany({
        where: {
          applicationId,
          status: ApplicationCapabilityStatus.ACTIVE,
        },
        select: { id: true, capabilityKey: true },
      }),
      this.prisma.platformCapabilityPolicy.findMany({
        where: { status: PlatformCapabilityPolicyStatus.DISABLED },
        select: { capabilityKey: true },
      }),
    ]);
    const disabledKeys = new Set(
      disabledPolicies.map(({ capabilityKey }) => capabilityKey),
    );
    const activeKeys = new Set(
      activeInstallations.map(({ id, capabilityKey }) =>
        this.installationKey(id, capabilityKey),
      ),
    );
    return release.capabilities
      .map((capability) => ({
        ...capability,
        capabilityKey: capability.key,
        manifestVersion: capability.version,
      }))
      .filter(
        (capability) =>
          activeKeys.has(
            this.installationKey(capability.id, capability.capabilityKey),
          ) &&
          !disabledKeys.has(capability.capabilityKey) &&
          this.panelAllows(scope, capability, release.panels, query.panelId) &&
          this.roleAllows(scope, capability),
      );
  }

  private async release(
    applicationId: string,
    version: number,
  ): Promise<PinnedCapabilityRelease> {
    const release = await this.prisma.publishedVersion.findUnique({
      where: {
        applicationId_version: { applicationId, version },
      },
      select: { capabilityManifest: true, uiSnapshot: true },
    });
    const manifest = publishedCapabilityManifest(release?.capabilityManifest);
    const ui = publishedUiSnapshot(release?.uiSnapshot);
    if (!manifest || !ui) this.missing();
    return {
      version,
      capabilities: manifest.capabilities,
      panels: ui.content.panels,
    };
  }

  private panelAllows(
    scope: RuntimeScope,
    capability: ReleasedCapability,
    panels: ReleasedPanel[],
    panelId: string | undefined,
  ) {
    return capability.panelIds.some((publishedPanelId) => {
      const panel = panels.find(({ id }) => id === publishedPanelId);
      if (
        !panel ||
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
      return (panel.audienceRoles ?? []).some(({ roleId }) =>
        roleIds.has(roleId),
      );
    });
  }

  private roleAllows(scope: RuntimeScope, capability: ReleasedCapability) {
    if (scope.isOwner) return true;
    if (scope.application.accessMode !== ApplicationAccessMode.RBAC)
      return true;
    const roleIds = new Set(scope.roleIds);
    return capability.roleBindings.some(({ roleId }) => roleIds.has(roleId));
  }

  private record(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private installationKey(id: string, capabilityKey: string) {
    return `${id}:${capabilityKey}`;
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
