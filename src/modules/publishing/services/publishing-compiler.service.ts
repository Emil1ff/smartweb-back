import { Injectable } from '@nestjs/common';
import {
  ApplicationAccessMode,
  ApplicationCapabilityStatus,
  ApplicationPanelMode,
  ApplicationPanelSurfaceType,
  ApplicationRegistrationMode,
  ApplicationStatus,
  BuilderPageStatus,
  DataModelStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import {
  ComponentGridService,
  type NormalizedGrid,
} from '@/modules/builder/services/component-grid.service';
import { ComponentRegistryService } from '@/modules/builder/services/component-registry.service';
import { ApplicationUiPolicyService } from '@/modules/application-access/policies/application-ui-policy.service';
import { CapabilityRegistryService } from '@/modules/capabilities/services/capability-registry.service';

export type ValidationIssue = {
  code: string;
  path: string;
  message: string;
};

@Injectable()
export class PublishingCompilerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly componentRegistry: ComponentRegistryService,
    private readonly componentGrid: ComponentGridService,
    private readonly uiPolicy: ApplicationUiPolicyService,
    private readonly capabilityRegistry: CapabilityRegistryService,
  ) {}

  snapshot(applicationId: string) {
    return this.prisma.application.findFirstOrThrow({
      where: {
        id: applicationId,
        deletedAt: null,
        workspace: { deletedAt: null },
        status: {
          in: [
            ApplicationStatus.DRAFT_ONLY,
            ApplicationStatus.ACTIVE,
            ApplicationStatus.MAINTENANCE,
          ],
        },
      },
      include: {
        draft: true,
        landingSite: true,
        panels: {
          orderBy: [{ order: 'asc' }, { id: 'asc' }],
          include: {
            audienceRoles: {
              select: { roleId: true },
            },
          },
        },
        pages: {
          where: { deletedAt: null },
          orderBy: [{ panelId: 'asc' }, { order: 'asc' }, { id: 'asc' }],
          include: {
            components: {
              where: { deletedAt: null },
              orderBy: [{ order: 'asc' }, { id: 'asc' }],
            },
          },
        },
        models: {
          where: { deletedAt: null },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          include: {
            fields: {
              where: { isDeprecated: false },
              orderBy: [{ order: 'asc' }, { id: 'asc' }],
            },
          },
        },
        relations: {
          where: { deletedAt: null },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
        accessPermissions: {
          where: { isActive: true },
          orderBy: [{ code: 'asc' }, { id: 'asc' }],
        },
        accessRoles: {
          where: { deletedAt: null },
          orderBy: [{ priority: 'desc' }, { name: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            isActive: true,
            isDefault: true,
            isOwner: true,
          },
        },
        capabilities: {
          where: { status: ApplicationCapabilityStatus.ACTIVE },
          orderBy: [{ installedAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            capabilityKey: true,
            manifestVersion: true,
            displayName: true,
            config: true,
            panelBindings: {
              orderBy: [{ panelId: 'asc' }],
              select: {
                panelId: true,
                panel: {
                  select: {
                    applicationId: true,
                    isActive: true,
                    surfaceType: true,
                  },
                },
              },
            },
            roleBindings: {
              orderBy: [{ scope: 'asc' }, { roleId: 'asc' }],
              select: {
                roleId: true,
                scope: true,
                role: {
                  select: {
                    applicationId: true,
                    isActive: true,
                    isOwner: true,
                    deletedAt: true,
                  },
                },
              },
            },
          },
        },
      },
    });
  }

  materializeForPublish(
    snapshot: Awaited<ReturnType<PublishingCompilerService['snapshot']>>,
  ) {
    return {
      ...snapshot,
      pages: snapshot.pages.map((page) => ({
        ...page,
        status:
          page.status === BuilderPageStatus.DRAFT
            ? BuilderPageStatus.ACTIVE
            : page.status,
      })),
      models: snapshot.models.map((model) => ({
        ...model,
        status:
          model.status === DataModelStatus.DRAFT
            ? DataModelStatus.ACTIVE
            : model.status,
      })),
      capabilities: snapshot.capabilities.map((capability) => ({
        id: capability.id,
        key: capability.capabilityKey,
        version: capability.manifestVersion,
        displayName: capability.displayName,
        config: capability.config,
        panelIds: capability.panelBindings.map(({ panelId }) => panelId),
        roleBindings: capability.roleBindings.map(({ roleId, scope }) => ({
          roleId,
          scope,
        })),
      })),
    };
  }

  releaseArtifacts(snapshot: PublishedSnapshot) {
    const { models, relations, capabilities, ...ui } = snapshot;
    return {
      snapshot,
      uiSnapshot: {
        formatVersion: 1 as const,
        content: ui,
      },
      schemaSnapshot: {
        formatVersion: 1 as const,
        models,
        relations,
      },
      capabilityManifest: {
        formatVersion: 1 as const,
        capabilities,
      },
    };
  }

  validate(
    snapshot: Awaited<ReturnType<PublishingCompilerService['snapshot']>>,
  ) {
    const issues: ValidationIssue[] = [];
    const permissionCodes = new Set(
      snapshot.accessPermissions.map(({ code }) => code),
    );
    const accessRoles = new Map(
      snapshot.accessRoles.map((role) => [role.id, role]),
    );
    const dashboardPanels = snapshot.panels.filter(
      ({ surfaceType }) =>
        surfaceType === ApplicationPanelSurfaceType.DASHBOARD,
    );
    const activePanels = dashboardPanels.filter((panel) => panel.isActive);
    if (!activePanels.length)
      issues.push({
        code: 'NO_ACTIVE_PANEL',
        path: 'panels',
        message: 'At least one active panel is required.',
      });
    if (
      snapshot.panelMode === ApplicationPanelMode.SINGLE &&
      activePanels.length !== 1
    )
      issues.push({
        code: 'SINGLE_PANEL_COUNT_INVALID',
        path: 'panels',
        message: 'A single-panel workspace requires exactly one active panel.',
      });
    if (
      snapshot.panelMode === ApplicationPanelMode.MULTIPLE &&
      snapshot.accessMode !== ApplicationAccessMode.RBAC
    )
      issues.push({
        code: 'MULTI_PANEL_REQUIRES_RBAC',
        path: 'accessMode',
        message: 'A multi-panel workspace requires RBAC access mode.',
      });
    if (activePanels.filter((panel) => panel.isDefault).length !== 1)
      issues.push({
        code: 'DEFAULT_PANEL_INVALID',
        path: 'panels',
        message: 'Exactly one active default panel is required.',
      });
    for (const panel of activePanels) {
      if (
        snapshot.accessMode === ApplicationAccessMode.RBAC &&
        snapshot.panelMode === ApplicationPanelMode.MULTIPLE &&
        !panel.audienceRoles.length
      )
        issues.push({
          code: 'PANEL_AUDIENCE_ROLE_REQUIRED',
          path: `panels.${panel.id}.audienceRoles`,
          message:
            'Every active multi-panel RBAC panel requires an audience role.',
        });
      if (
        snapshot.accessMode === ApplicationAccessMode.RBAC &&
        snapshot.panelMode === ApplicationPanelMode.MULTIPLE
      )
        for (const { roleId } of panel.audienceRoles) {
          const role = accessRoles.get(roleId);
          if (role?.isDefault)
            issues.push({
              code: 'PANEL_AUDIENCE_DEFAULT_ROLE_NOT_ALLOWED',
              path: `panels.${panel.id}.audienceRoles`,
              message:
                'Default application roles cannot be multi-panel audience roles.',
            });
          else if (!role || !role.isActive || role.isOwner)
            issues.push({
              code: 'PANEL_AUDIENCE_ROLE_INVALID',
              path: `panels.${panel.id}.audienceRoles`,
              message:
                'Every multi-panel audience role must be active and non-owner.',
            });
        }
      issues.push(
        ...this.uiPolicy.validate(
          panel.accessPolicy,
          `panels.${panel.id}.accessPolicy`,
          snapshot.accessMode,
          permissionCodes,
        ),
      );
      const pages = snapshot.pages.filter((page) => page.panelId === panel.id);
      if (
        pages.filter(
          (page) => page.isHome && page.status !== BuilderPageStatus.HIDDEN,
        ).length !== 1
      )
        issues.push({
          code: 'PANEL_HOME_INVALID',
          path: `panels.${panel.id}.pages`,
          message: 'Each active panel requires exactly one home page.',
        });
      for (const page of pages) {
        issues.push(
          ...this.uiPolicy.validate(
            page.accessPolicy,
            `pages.${page.id}.accessPolicy`,
            snapshot.accessMode,
            permissionCodes,
          ),
        );
        const layout = this.record(page.layout);
        const grid = this.record(layout.grid);
        if (layout.version !== 1 || grid.columns !== 12)
          issues.push({
            code: 'PAGE_LAYOUT_INVALID',
            path: `pages.${page.id}.layout`,
            message: 'Page layout must use version 1 and a 12-column grid.',
          });
        this.validateComponents(
          snapshot,
          page,
          permissionCodes,
          issues,
          'MODEL',
        );
      }
    }
    this.validateLanding(snapshot, permissionCodes, issues);
    if (
      snapshot.registrationMode === ApplicationRegistrationMode.PUBLIC &&
      snapshot.accessMode === ApplicationAccessMode.RBAC &&
      snapshot.panelMode === ApplicationPanelMode.MULTIPLE
    ) {
      const registrationRoleId = snapshot.registrationRoleId;
      const registrationRole = registrationRoleId
        ? accessRoles.get(registrationRoleId)
        : undefined;
      if (
        !registrationRoleId ||
        !registrationRole ||
        !registrationRole.isActive ||
        registrationRole.isOwner ||
        registrationRole.isDefault
      )
        issues.push({
          code: 'REGISTRATION_AUDIENCE_ROLE_INVALID',
          path: 'registrationRoleId',
          message:
            'Public multi-panel registration requires an active non-owner, non-default audience role.',
        });
      else {
        const audiencePanelCount = activePanels.filter((panel) =>
          panel.audienceRoles.some(
            ({ roleId }) => roleId === registrationRoleId,
          ),
        ).length;
        if (audiencePanelCount !== 1)
          issues.push({
            code: 'REGISTRATION_AUDIENCE_PANEL_COUNT_INVALID',
            path: 'registrationRoleId',
            message:
              'The public registration audience role must expose exactly one active panel.',
          });
      }
    }
    const modelIds = new Set(snapshot.models.map(({ id }) => id));
    for (const relation of snapshot.relations) {
      if (
        !modelIds.has(relation.sourceModelId) ||
        !modelIds.has(relation.targetModelId)
      )
        issues.push({
          code: 'RELATION_MODEL_MISSING',
          path: `relations.${relation.id}`,
          message: 'Relation references an inactive model.',
        });
    }
    this.validateCapabilities(snapshot, issues);
    return issues;
  }

  private validateCapabilities(
    snapshot: Awaited<ReturnType<PublishingCompilerService['snapshot']>>,
    issues: ValidationIssue[],
  ) {
    for (const capability of snapshot.capabilities) {
      const definition = this.capabilityRegistry.definition(
        capability.capabilityKey,
      );
      if (
        !definition ||
        !definition.installable ||
        !definition.providerRegistered
      )
        issues.push({
          code: 'CAPABILITY_DEFINITION_NOT_PUBLISHABLE',
          path: `capabilities.${capability.id}.capabilityKey`,
          message:
            'Every published capability must still have an installable registered provider.',
        });
      for (const binding of capability.panelBindings) {
        if (
          binding.panel.applicationId !== snapshot.id ||
          !binding.panel.isActive ||
          binding.panel.surfaceType !== ApplicationPanelSurfaceType.DASHBOARD
        )
          issues.push({
            code: 'CAPABILITY_PANEL_BINDING_INVALID',
            path: `capabilities.${capability.id}.panelBindings.${binding.panelId}`,
            message:
              'Every published capability panel binding must reference an active dashboard panel from this application.',
          });
      }
      for (const binding of capability.roleBindings) {
        if (
          binding.role.applicationId !== snapshot.id ||
          !binding.role.isActive ||
          binding.role.isOwner ||
          binding.role.deletedAt !== null
        )
          issues.push({
            code: 'CAPABILITY_ROLE_BINDING_INVALID',
            path: `capabilities.${capability.id}.roleBindings.${binding.roleId}.${binding.scope}`,
            message:
              'Every published capability role binding must reference an active non-owner role from this application.',
          });
      }
    }
  }

  private validateLanding(
    snapshot: Awaited<ReturnType<PublishingCompilerService['snapshot']>>,
    permissionCodes: ReadonlySet<string>,
    issues: ValidationIssue[],
  ) {
    const landingPanels = snapshot.panels.filter(
      ({ surfaceType }) => surfaceType === ApplicationPanelSurfaceType.LANDING,
    );
    const landing = snapshot.landingSite;
    if (!landing) {
      if (landingPanels.length)
        issues.push({
          code: 'LANDING_PANEL_ORPHANED',
          path: 'panels',
          message: 'A landing panel cannot exist without a landing site.',
        });
      return;
    }
    const panel = landingPanels.find(({ id }) => id === landing.panelId);
    if (!panel || landingPanels.length !== 1) {
      issues.push({
        code: 'LANDING_PANEL_INVALID',
        path: 'landingSite.panelId',
        message: 'A landing site requires exactly one dedicated landing panel.',
      });
      return;
    }
    if (!panel.isActive)
      issues.push({
        code: 'LANDING_PANEL_INACTIVE',
        path: `panels.${panel.id}.isActive`,
        message: 'The landing panel must remain active.',
      });
    if (panel.isDefault)
      issues.push({
        code: 'LANDING_PANEL_DEFAULT_NOT_ALLOWED',
        path: `panels.${panel.id}.isDefault`,
        message: 'A landing panel cannot be the dashboard default panel.',
      });
    if (panel.audienceRoles.length)
      issues.push({
        code: 'LANDING_PANEL_AUDIENCE_NOT_ALLOWED',
        path: `panels.${panel.id}.audienceRoles`,
        message: 'Landing visibility is not controlled by dashboard audiences.',
      });
    if (panel.accessPolicy !== null)
      issues.push({
        code: 'LANDING_ACCESS_POLICY_NOT_ALLOWED',
        path: `panels.${panel.id}.accessPolicy`,
        message: 'Landing access is controlled by landing visibility.',
      });
    const pages = snapshot.pages.filter(({ panelId }) => panelId === panel.id);
    if (
      pages.filter(
        ({ isHome, status }) => isHome && status !== BuilderPageStatus.HIDDEN,
      ).length !== 1
    )
      issues.push({
        code: 'LANDING_HOME_INVALID',
        path: `panels.${panel.id}.pages`,
        message: 'A landing site requires exactly one home page.',
      });
    for (const page of pages) {
      if (page.accessPolicy !== null)
        issues.push({
          code: 'LANDING_ACCESS_POLICY_NOT_ALLOWED',
          path: `pages.${page.id}.accessPolicy`,
          message: 'Landing pages cannot use dashboard access policies.',
        });
      const layout = this.record(page.layout);
      const grid = this.record(layout.grid);
      if (layout.version !== 1 || grid.columns !== 12)
        issues.push({
          code: 'LANDING_PAGE_LAYOUT_INVALID',
          path: `pages.${page.id}.layout`,
          message: 'Landing page layout must use version 1 and 12 columns.',
        });
      for (const component of page.components)
        if (component.accessPolicy !== null)
          issues.push({
            code: 'LANDING_ACCESS_POLICY_NOT_ALLOWED',
            path: `pages.${page.id}.components.${component.id}.accessPolicy`,
            message: 'Landing components cannot use dashboard access policies.',
          });
      this.validateComponents(snapshot, page, permissionCodes, issues, 'NONE');
    }
  }

  private validateComponents(
    snapshot: Awaited<ReturnType<PublishingCompilerService['snapshot']>>,
    page: Awaited<
      ReturnType<PublishingCompilerService['snapshot']>
    >['pages'][number],
    permissionCodes: ReadonlySet<string>,
    issues: ValidationIssue[],
    expectedDataSource: 'MODEL' | 'NONE',
  ) {
    const allowedPanelIds = new Set(
      snapshot.panels
        .filter(({ surfaceType }) =>
          expectedDataSource === 'NONE'
            ? surfaceType === ApplicationPanelSurfaceType.LANDING
            : surfaceType === ApplicationPanelSurfaceType.DASHBOARD,
        )
        .map(({ id }) => id),
    );
    const activePageIds = new Set(
      snapshot.pages
        .filter(({ panelId }) => allowedPanelIds.has(panelId))
        .map(({ id }) => id),
    );
    const models = new Map(snapshot.models.map((model) => [model.id, model]));
    const grids: { id: string; grid: NormalizedGrid }[] = [];
    for (const component of page.components) {
      issues.push(
        ...this.uiPolicy.validate(
          component.accessPolicy,
          `pages.${page.id}.components.${component.id}.accessPolicy`,
          snapshot.accessMode,
          permissionCodes,
        ),
      );
      for (const action of this.uiPolicy.actionPolicies(component.config))
        issues.push(
          ...this.uiPolicy.validate(
            action.policy,
            `pages.${page.id}.components.${component.id}.config.${action.path}`,
            snapshot.accessMode,
            permissionCodes,
          ),
        );
      let componentDefinition:
        ReturnType<ComponentRegistryService['resolve']> | undefined;
      try {
        componentDefinition = this.componentRegistry.resolve(
          component.type,
          component.componentVersion,
        );
      } catch {
        issues.push({
          code: 'COMPONENT_VERSION_UNSUPPORTED',
          path: `pages.${page.id}.components.${component.id}.componentVersion`,
          message: 'Component type/version is not supported by the registry.',
        });
      }
      if (
        componentDefinition &&
        componentDefinition.dataSource !== expectedDataSource
      )
        issues.push({
          code:
            expectedDataSource === 'NONE'
              ? 'LANDING_COMPONENT_TYPE_INVALID'
              : 'DASHBOARD_COMPONENT_TYPE_INVALID',
          path: `pages.${page.id}.components.${component.id}.type`,
          message:
            expectedDataSource === 'NONE'
              ? 'Landing pages accept presentation components only.'
              : 'Dashboard pages accept data-model components only.',
        });
      const grid = this.record(component.grid);
      if (!grid.desktop || !grid.tablet || !grid.mobile) {
        issues.push({
          code: 'COMPONENT_GRID_INVALID',
          path: `pages.${page.id}.components.${component.id}.grid`,
          message: 'Desktop, tablet and mobile placements are required.',
        });
      } else {
        grids.push({
          id: component.id,
          grid: component.grid as unknown as NormalizedGrid,
        });
      }
      const binding = this.record(component.binding);
      const modelId =
        typeof binding.modelId === 'string' ? binding.modelId : undefined;
      const model = modelId ? models.get(modelId) : undefined;
      if (componentDefinition?.dataSource === 'NONE') {
        if (Object.keys(binding).length)
          issues.push({
            code: 'COMPONENT_BINDING_INVALID',
            path: `pages.${page.id}.components.${component.id}.binding`,
            message: 'Presentational components cannot reference a model.',
          });
      } else if (!model) {
        issues.push({
          code: 'COMPONENT_MODEL_MISSING',
          path: `pages.${page.id}.components.${component.id}.binding.modelId`,
          message: 'Component references a missing or deleted model.',
        });
      } else {
        const fieldKeys = new Set(model.fields.map(({ key }) => key));
        const references = [
          ...(Array.isArray(binding.columns) ? binding.columns : []),
          ...(Array.isArray(binding.fields) ? binding.fields : []),
          ...(typeof binding.field === 'string' ? [binding.field] : []),
        ];
        const missing = references.find(
          (key) => typeof key !== 'string' || !fieldKeys.has(key),
        );
        if (missing !== undefined)
          issues.push({
            code: 'COMPONENT_FIELD_MISSING',
            path: `pages.${page.id}.components.${component.id}.binding`,
            message: `Component references missing field ${
              typeof missing === 'string' ? missing : 'unknown'
            }.`,
          });
      }
      for (const targetPageId of this.actionTargets(component.config)) {
        if (!activePageIds.has(targetPageId))
          issues.push({
            code: 'COMPONENT_ACTION_TARGET_MISSING',
            path: `pages.${page.id}.components.${component.id}.config`,
            message: 'Component action references a missing page.',
          });
      }
    }
    try {
      this.componentGrid.validate(grids);
    } catch {
      issues.push({
        code: 'COMPONENT_GRID_OVERLAP',
        path: `pages.${page.id}.components`,
        message: 'Components overlap at one or more responsive breakpoints.',
      });
    }
  }

  private actionTargets(value: Prisma.JsonValue) {
    const config = this.record(value);
    const candidates = [
      ...(Array.isArray(config.rowActions) ? config.rowActions : []),
      ...(Array.isArray(config.actions) ? config.actions : []),
      ...(Array.isArray(config.items) ? config.items : []),
      ...(Array.isArray(config.links) ? config.links : []),
      config.successAction,
      config.action,
      config.primaryAction,
      config.secondaryAction,
    ];
    return candidates.flatMap((candidate) => {
      const action = this.record(candidate ?? null);
      return typeof action.targetPageId === 'string'
        ? [action.targetPageId]
        : [];
    });
  }

  private record(value: Prisma.JsonValue): Record<string, Prisma.JsonValue> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, Prisma.JsonValue>)
      : {};
  }
}

export type PublishingSnapshot = Awaited<
  ReturnType<PublishingCompilerService['snapshot']>
>;
export type PublishedSnapshot = ReturnType<
  PublishingCompilerService['materializeForPublish']
>;
export type PublishedReleaseArtifacts = ReturnType<
  PublishingCompilerService['releaseArtifacts']
>;
export type PublishedUiSnapshot = PublishedReleaseArtifacts['uiSnapshot'];
export type PublishedSchemaSnapshot =
  PublishedReleaseArtifacts['schemaSnapshot'];
export type PublishedCapabilityManifest =
  PublishedReleaseArtifacts['capabilityManifest'];
