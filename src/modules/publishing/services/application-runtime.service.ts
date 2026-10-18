import { Injectable, NotFoundException } from '@nestjs/common';
import {
  ApplicationAccessMode,
  ApplicationPanelSurfaceType,
  ApplicationPanelMode,
  ApplicationStatus,
  BuilderPageStatus,
  Prisma,
} from '@prisma/client';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationRuntimePolicyService } from '@/modules/application-access/policies/application-runtime-policy.service';
import { ApplicationUiPolicyService } from '@/modules/application-access/policies/application-ui-policy.service';
import { CapabilityRuntimeService } from '@/modules/capabilities/services/capability-runtime.service';
import type {
  PublishedSnapshot,
  PublishingSnapshot,
} from '@/modules/publishing/services/publishing-compiler.service';
import { hydratePublishedRelease } from '@/modules/publishing/services/published-release';
import { selectRuntimeSchema } from '@/modules/publishing/services/runtime-schema-selection';

@Injectable()
export class ApplicationRuntimeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runtimePolicy: ApplicationRuntimePolicyService,
    private readonly uiPolicy: ApplicationUiPolicyService,
    private readonly capabilityRuntime: CapabilityRuntimeService,
  ) {}

  async bootstrap(
    lang: string,
    actor: AuthenticatedUser | undefined,
    applicationId: string,
  ) {
    const { scope, snapshot, publishedVersion } = await this.resolve(
      actor,
      applicationId,
    );
    const panels = snapshot.panels
      .filter(
        (panel) =>
          panel.isActive &&
          panel.surfaceType === ApplicationPanelSurfaceType.DASHBOARD &&
          this.panelAllows(scope, panel) &&
          this.uiPolicy.allows(scope, panel.accessPolicy),
      )
      .map((panel) => ({
        id: panel.id,
        key: panel.key,
        name: panel.name,
        slug: panel.slug,
        layoutType: panel.layoutType,
        order: panel.order,
        isDefault: panel.isDefault,
        themeOverride: panel.themeOverride,
        pages: snapshot.pages
          .filter(
            (page) =>
              page.panelId === panel.id &&
              page.status === BuilderPageStatus.ACTIVE &&
              this.uiPolicy.allows(scope, page.accessPolicy),
          )
          .map((page) => ({
            id: page.id,
            key: page.key,
            name: page.name,
            slug: page.slug,
            icon: page.icon,
            type: page.type,
            order: page.order,
            isHome: page.isHome,
            isSystem: page.isSystem,
          })),
      }))
      .filter(({ pages }) => pages.length > 0);
    const capabilities = actor
      ? (
          await this.capabilityRuntime.resolveManifestData(
            lang,
            actor,
            applicationId,
            {},
            {
              version: publishedVersion,
              capabilities: snapshot.capabilities,
              panels: snapshot.panels,
            },
          )
        ).capabilities
      : [];
    return this.response(lang, 'publishing.runtime.bootstrap.retrieved', {
      application: this.application(
        snapshot,
        publishedVersion,
        scope.application,
      ),
      access: {
        membership: scope.membership,
        roles: scope.roles,
        permissionCodes: scope.permissionCodes,
        recordScopes: scope.recordScopes,
        isOwner: scope.isOwner,
      },
      panels,
      capabilities,
    });
  }

  async page(
    lang: string,
    actor: AuthenticatedUser | undefined,
    applicationId: string,
    panelSlug: string,
    pageSlug: string,
  ) {
    const { scope, snapshot, publishedVersion } = await this.resolve(
      actor,
      applicationId,
    );
    const panel = snapshot.panels.find(
      (item) =>
        item.isActive &&
        item.surfaceType === ApplicationPanelSurfaceType.DASHBOARD &&
        this.panelAllows(scope, item) &&
        item.slug === panelSlug &&
        this.uiPolicy.allows(scope, item.accessPolicy),
    );
    const page = panel
      ? snapshot.pages.find(
          (item) =>
            item.panelId === panel.id &&
            item.slug === pageSlug &&
            this.uiPolicy.allows(scope, item.accessPolicy),
        )
      : undefined;
    if (!panel || !page) this.missing();
    const components = page.components.filter(
      (component) =>
        this.uiPolicy.allows(scope, component.accessPolicy) &&
        this.componentBindingAllows(scope, snapshot, component.binding),
    );
    const modelIds = new Set(
      components.flatMap((component) => {
        const binding = this.object(component.binding);
        return typeof binding.modelId === 'string' ? [binding.modelId] : [];
      }),
    );
    const { models, relations } = selectRuntimeSchema(
      snapshot,
      modelIds,
      (model) => this.modelAllows(scope, model),
    );
    return this.response(lang, 'publishing.runtime.page.retrieved', {
      application: this.application(
        snapshot,
        publishedVersion,
        scope.application,
      ),
      panel: {
        id: panel.id,
        key: panel.key,
        name: panel.name,
        slug: panel.slug,
        layoutType: panel.layoutType,
        themeOverride: panel.themeOverride,
      },
      page: {
        id: page.id,
        key: page.key,
        name: page.name,
        slug: page.slug,
        icon: page.icon,
        type: page.type,
        layout: page.layout,
        dataBindings: page.dataBindings,
        presentation: page.presentation,
        isHome: page.isHome,
        isSystem: page.isSystem,
        components: components.map((component) => ({
          id: component.id,
          key: component.key,
          type: component.type,
          componentVersion: component.componentVersion,
          grid: component.grid,
          config: this.uiPolicy.filterActionConfig(component.config, scope),
          binding: component.binding,
          order: component.order,
          version: component.version,
        })),
      },
      models: models.map((model) => ({
        id: model.id,
        key: model.key,
        name: model.name,
        pluralName: model.pluralName,
        ownershipMode: model.ownershipMode,
        version: model.version,
        fields: model.fields,
      })),
      relations,
      records: [],
      dataMode: 'SCHEMA_ONLY',
    });
  }

  private async resolve(
    actor: AuthenticatedUser | undefined,
    applicationId: string,
  ) {
    const scope = await this.runtimePolicy.resolve(actor, applicationId);
    if (
      scope.application.status !== ApplicationStatus.ACTIVE ||
      scope.application.publishedVersion < 1
    )
      this.missing();
    const version = await this.prisma.publishedVersion.findUnique({
      where: {
        applicationId_version: {
          applicationId,
          version: scope.application.publishedVersion,
        },
      },
      select: {
        uiSnapshot: true,
        schemaSnapshot: true,
        capabilityManifest: true,
        version: true,
      },
    });
    const snapshot = version ? hydratePublishedRelease(version) : undefined;
    if (!version || !snapshot) this.missing();
    return {
      scope,
      snapshot,
      publishedVersion: version.version,
    };
  }

  private application(
    snapshot: PublishedSnapshot,
    publishedVersion: number,
    runtimeApplication: Pick<
      Awaited<
        ReturnType<ApplicationRuntimePolicyService['resolve']>
      >['application'],
      'visibility' | 'accessMode' | 'panelMode' | 'registrationMode'
    >,
  ) {
    return {
      id: snapshot.id,
      name: snapshot.name,
      slug: snapshot.slug,
      type: snapshot.type,
      visibility: runtimeApplication.visibility,
      accessMode: runtimeApplication.accessMode,
      panelMode: runtimeApplication.panelMode,
      registrationMode: runtimeApplication.registrationMode,
      defaultLanguage: snapshot.defaultLanguage,
      theme: snapshot.theme,
      publishedVersion,
    };
  }

  private object(value: Prisma.JsonValue): Record<string, Prisma.JsonValue> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, Prisma.JsonValue>)
      : {};
  }

  private panelAllows(
    scope: Awaited<ReturnType<ApplicationRuntimePolicyService['resolve']>>,
    panel: PublishedSnapshot['panels'][number],
  ) {
    if (scope.isOwner) return true;
    if (scope.application.accessMode !== ApplicationAccessMode.RBAC)
      return true;
    if (scope.application.panelMode !== ApplicationPanelMode.MULTIPLE)
      return true;
    const audienceRoleIds =
      panel.audienceRoles?.map(({ roleId }) => roleId) ?? [];
    if (!audienceRoleIds.length) return false;
    const assigned = new Set(scope.roleIds);
    return audienceRoleIds.some((roleId) => assigned.has(roleId));
  }

  private componentBindingAllows(
    scope: Awaited<ReturnType<ApplicationRuntimePolicyService['resolve']>>,
    snapshot: PublishedSnapshot,
    bindingValue: Prisma.JsonValue,
  ) {
    const binding = this.object(bindingValue);
    if (typeof binding.modelId !== 'string') return true;
    const model = snapshot.models.find(({ id }) => id === binding.modelId);
    if (!model) return false;
    return this.modelAllows(scope, model);
  }

  private modelAllows(
    scope: Awaited<ReturnType<ApplicationRuntimePolicyService['resolve']>>,
    model: PublishingSnapshot['models'][number],
  ) {
    if (
      scope.isOwner ||
      scope.application.accessMode !== ApplicationAccessMode.RBAC
    )
      return true;
    return scope.permissionCodes.includes(`${model.key}.View`);
  }

  private missing(): never {
    throw new NotFoundException({
      code: 'APPLICATION_RUNTIME_PAGE_NOT_FOUND',
      message: 'Application runtime content was not found.',
    });
  }

  private response(
    lang: string,
    messageKey: Parameters<typeof buildLocalizedResponse>[1]['messageKey'],
    data: Record<string, unknown>,
  ) {
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey,
      data,
      domain: 'dashboard-builder',
    });
  }
}
