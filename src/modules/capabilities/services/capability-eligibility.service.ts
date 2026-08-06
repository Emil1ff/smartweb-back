import { Injectable } from '@nestjs/common';
import {
  ApplicationAccessMode,
  ApplicationPanelSurfaceType,
  CapabilityAudienceScope,
  Prisma,
} from '@prisma/client';
import type { CapabilityDefinition } from '@/modules/capabilities/interfaces/capability-provider.interface';
import { CapabilityRegistryService } from '@/modules/capabilities/services/capability-registry.service';

export type CapabilityRoleBindingInput = {
  roleId: string;
  scope: CapabilityAudienceScope;
};

export type CapabilityEligibilityCandidate = {
  applicationId: string;
  accessMode: ApplicationAccessMode;
  capabilityKey: string;
  manifestVersion: number;
  config: Record<string, unknown>;
  panelIds: string[];
  roleBindings: CapabilityRoleBindingInput[];
};

export type CapabilityEligibilityIssue = {
  code: string;
  severity: 'ERROR';
  path: string;
  message: string;
};

type EligibilityDb = Pick<
  Prisma.TransactionClient,
  'applicationPanel' | 'applicationRole' | 'applicationCapability' | 'dataModel'
>;

@Injectable()
export class CapabilityEligibilityService {
  constructor(private readonly registry: CapabilityRegistryService) {}

  async evaluate(db: EligibilityDb, candidate: CapabilityEligibilityCandidate) {
    const definition = this.registry.definition(candidate.capabilityKey);
    const checks: CapabilityEligibilityIssue[] = [];
    let provider = true;
    let configuration = true;
    let panels = true;
    let roles = true;
    let dependencies = true;

    if (!definition) {
      provider = false;
      checks.push(
        this.issue(
          'CAPABILITY_DEFINITION_MISSING',
          'capabilityKey',
          'Capability definition does not exist in the server registry.',
        ),
      );
    } else {
      if (!definition.platformEnabled) {
        provider = false;
        checks.push(
          this.issue(
            'CAPABILITY_PLATFORM_DISABLED',
            'capabilityKey',
            'This capability is disabled by the platform and cannot be activated.',
          ),
        );
      } else if (!definition.installable || !definition.providerRegistered) {
        provider = false;
        checks.push(
          this.issue(
            'CAPABILITY_PROVIDER_UNAVAILABLE',
            'capabilityKey',
            'This capability has no operational provider and cannot be activated.',
          ),
        );
      }
      if (candidate.manifestVersion !== definition.currentVersion) {
        provider = false;
        checks.push(
          this.issue(
            'CAPABILITY_VERSION_UNSUPPORTED',
            'manifestVersion',
            `Capability manifest version ${candidate.manifestVersion} is not supported. Current version is ${definition.currentVersion}.`,
          ),
        );
      }
      const configIssues = this.registry.validateConfig(
        definition,
        candidate.config,
      );
      if (configIssues.length) configuration = false;
      checks.push(
        ...configIssues.map((issue) =>
          this.issue(issue.code, issue.path, issue.message),
        ),
      );
      const providerImplementation = this.registry.provider(definition.key);
      const providerIssues = providerImplementation?.validateEligibility
        ? await providerImplementation.validateEligibility(
            {
              applicationId: candidate.applicationId,
              config: candidate.config,
              panelIds: candidate.panelIds,
              roleBindings: candidate.roleBindings,
            },
            db,
          )
        : [];
      if (providerIssues.length) configuration = false;
      checks.push(
        ...providerIssues.map((issue) =>
          this.issue(issue.code, issue.path, issue.message),
        ),
      );
      const dependencyKeys = this.dependencies(definition);
      if (dependencyKeys.length) {
        const installedDependencies = await db.applicationCapability.count({
          where: {
            applicationId: candidate.applicationId,
            capabilityKey: { in: dependencyKeys },
            status: 'ACTIVE',
          },
        });
        if (installedDependencies !== dependencyKeys.length) {
          dependencies = false;
          checks.push(
            this.issue(
              'CAPABILITY_DEPENDENCY_MISSING',
              'capabilityKey',
              `Active dependencies are required: ${dependencyKeys.join(', ')}.`,
            ),
          );
        }
      }
    }

    const uniquePanelIds = [...new Set(candidate.panelIds)];
    if (uniquePanelIds.length !== candidate.panelIds.length) {
      panels = false;
      checks.push(
        this.issue(
          'CAPABILITY_PANEL_BINDING_DUPLICATE',
          'panelIds',
          'Panel bindings must be unique.',
        ),
      );
    }
    if (definition?.panelBinding === 'REQUIRED' && !uniquePanelIds.length) {
      panels = false;
      checks.push(
        this.issue(
          'CAPABILITY_PANEL_BINDING_REQUIRED',
          'panelIds',
          'At least one active dashboard panel is required.',
        ),
      );
    }
    if (definition?.panelBinding === 'NONE' && uniquePanelIds.length) {
      panels = false;
      checks.push(
        this.issue(
          'CAPABILITY_PANEL_BINDING_NOT_SUPPORTED',
          'panelIds',
          'This capability cannot be bound to application panels.',
        ),
      );
    }
    if (uniquePanelIds.length) {
      const activePanels = await db.applicationPanel.count({
        where: {
          applicationId: candidate.applicationId,
          id: { in: uniquePanelIds },
          surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
          isActive: true,
        },
      });
      if (activePanels !== uniquePanelIds.length) {
        panels = false;
        checks.push(
          this.issue(
            'CAPABILITY_PANEL_BINDING_INVALID',
            'panelIds',
            'Every panel binding must reference an active dashboard panel from this application.',
          ),
        );
      }
    }

    const roleKeys = candidate.roleBindings.map(
      ({ roleId, scope }) => `${roleId}:${scope}`,
    );
    if (new Set(roleKeys).size !== roleKeys.length) {
      roles = false;
      checks.push(
        this.issue(
          'CAPABILITY_ROLE_BINDING_DUPLICATE',
          'roleBindings',
          'Role and audience-scope pairs must be unique.',
        ),
      );
    }
    if (
      definition?.requiresRbac &&
      candidate.accessMode !== ApplicationAccessMode.RBAC
    ) {
      roles = false;
      checks.push(
        this.issue(
          'CAPABILITY_REQUIRES_RBAC',
          'accessMode',
          'This capability requires application RBAC mode.',
        ),
      );
    }
    if (
      candidate.accessMode !== ApplicationAccessMode.RBAC &&
      candidate.roleBindings.length
    ) {
      roles = false;
      checks.push(
        this.issue(
          'CAPABILITY_ROLE_BINDING_REQUIRES_RBAC',
          'roleBindings',
          'Role bindings can only be configured while application RBAC is enabled.',
        ),
      );
    }
    if (
      definition?.roleBinding === 'REQUIRED' &&
      !candidate.roleBindings.some(
        ({ scope }) => scope === CapabilityAudienceScope.ACCESS,
      )
    ) {
      roles = false;
      checks.push(
        this.issue(
          'CAPABILITY_ACCESS_ROLE_REQUIRED',
          'roleBindings',
          'At least one ACCESS role binding is required.',
        ),
      );
    }
    if (definition?.roleBinding === 'NONE' && candidate.roleBindings.length) {
      roles = false;
      checks.push(
        this.issue(
          'CAPABILITY_ROLE_BINDING_NOT_SUPPORTED',
          'roleBindings',
          'This capability does not support role bindings.',
        ),
      );
    }
    const uniqueRoleIds = [
      ...new Set(candidate.roleBindings.map(({ roleId }) => roleId)),
    ];
    if (uniqueRoleIds.length) {
      const activeRoles = await db.applicationRole.count({
        where: {
          applicationId: candidate.applicationId,
          id: { in: uniqueRoleIds },
          isActive: true,
          isOwner: false,
          deletedAt: null,
        },
      });
      if (activeRoles !== uniqueRoleIds.length) {
        roles = false;
        checks.push(
          this.issue(
            'CAPABILITY_ROLE_BINDING_INVALID',
            'roleBindings',
            'Every role binding must reference an active non-owner role from this application.',
          ),
        );
      }
    }

    return {
      eligible: checks.length === 0,
      capabilityKey: candidate.capabilityKey,
      manifestVersion: candidate.manifestVersion,
      checks,
      requirements: {
        provider,
        configuration,
        panels,
        roles,
        dependencies,
      },
    };
  }

  private dependencies(definition: CapabilityDefinition): string[] {
    const candidate = definition as CapabilityDefinition & {
      dependencies?: string[];
    };
    return candidate.dependencies ?? [];
  }

  private issue(
    code: string,
    path: string,
    message: string,
  ): CapabilityEligibilityIssue {
    return { code, severity: 'ERROR', path, message };
  }
}
