import { createHash } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import {
  ApplicationAccessMode,
  ApplicationCapabilityStatus,
  ApplicationMemberRole,
  ApplicationMembershipStatus,
  ApplicationPanelMode,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import { ApplicationUiPolicyService } from '@/modules/application-access/policies/application-ui-policy.service';
import { APPLICATION_SYSTEM_PERMISSIONS } from '@/modules/application-system/constants/application-system.constants';

export type ApplicationAccessModeState = {
  id: string;
  workspaceId: string;
  accessMode: ApplicationAccessMode;
  panelMode: ApplicationPanelMode;
  version: number;
  publishedVersion: number;
};

type AccessModeDb = Pick<
  Prisma.TransactionClient,
  | 'application'
  | 'applicationPanel'
  | 'builderPage'
  | 'builderComponent'
  | 'dataModel'
  | 'applicationPermission'
  | 'applicationRole'
  | 'applicationMembership'
  | 'applicationRoleAssignment'
  | 'applicationCapabilityRole'
  | 'publishedVersion'
>;

@Injectable()
export class ApplicationAccessModeImpactService {
  constructor(private readonly uiPolicy: ApplicationUiPolicyService) {}

  async state(
    db: AccessModeDb | PrismaService,
    applicationId: string,
  ): Promise<ApplicationAccessModeState> {
    const application = await db.application.findFirst({
      where: { id: applicationId, deletedAt: null },
      select: {
        id: true,
        workspaceId: true,
        accessMode: true,
        panelMode: true,
        version: true,
        publishedVersion: true,
      },
    });
    if (!application)
      throw new NotFoundException({
        code: 'APPLICATION_NOT_FOUND',
        message: 'Application was not found.',
      });
    return application;
  }

  async calculate(
    db: AccessModeDb | PrismaService,
    state: ApplicationAccessModeState,
    targetMode: ApplicationAccessMode,
  ) {
    const [
      models,
      permissions,
      roles,
      memberships,
      assignments,
      policyPaths,
      capabilityRoleBindings,
    ] = await Promise.all([
      db.dataModel.findMany({
        where: { applicationId: state.id, deletedAt: null },
        select: { key: true },
      }),
      db.applicationPermission.findMany({
        where: { applicationId: state.id },
        select: { code: true, isActive: true },
      }),
      db.applicationRole.findMany({
        where: { applicationId: state.id },
        select: {
          normalizedName: true,
          isActive: true,
          deletedAt: true,
        },
      }),
      db.applicationMembership.findMany({
        where: {
          applicationId: state.id,
          role: ApplicationMemberRole.USER,
          status: ApplicationMembershipStatus.ACTIVE,
          deletedAt: null,
        },
        select: { id: true, roles: { select: { roleId: true }, take: 1 } },
      }),
      db.applicationRoleAssignment.count({
        where: { membership: { applicationId: state.id } },
      }),
      this.policyPaths(db, state),
      db.applicationCapabilityRole.count({
        where: {
          applicationId: state.id,
          capability: {
            status: { not: ApplicationCapabilityStatus.UNINSTALLED },
          },
        },
      }),
    ]);
    const existingPermissions = new Map(
      permissions.map(({ code, isActive }) => [code, isActive]),
    );
    const expectedPermissions = [
      APPLICATION_SYSTEM_PERMISSIONS.AUDIT_VIEW.code,
      ...models.flatMap(({ key }) =>
        ['View', 'Create', 'Update', 'Delete', 'Export'].map(
          (action) => `${key}.${action}`,
        ),
      ),
    ];
    const roleByName = new Map(
      roles.map((role) => [role.normalizedName, role]),
    );
    const systemRoleNames = ['APPLICATION_OWNER', 'APPLICATION_USER'];
    const blockers =
      targetMode === ApplicationAccessMode.SIMPLE
        ? [
            ...(policyPaths.length
              ? [
                  {
                    code: 'RBAC_UI_POLICIES_ACTIVE',
                    count: policyPaths.length,
                    paths: policyPaths.slice(0, 50),
                    message:
                      'Remove permission-based UI policies and publish a clean version before enabling SIMPLE mode.',
                  },
                ]
              : []),
            ...(capabilityRoleBindings
              ? [
                  {
                    code: 'CAPABILITY_ROLE_BINDINGS_REQUIRE_RBAC',
                    count: capabilityRoleBindings,
                    message:
                      'Remove application capability role bindings before enabling SIMPLE mode.',
                  },
                ]
              : []),
          ]
        : [];
    return {
      applicationId: state.id,
      applicationVersion: state.version,
      currentMode: state.accessMode,
      targetMode,
      activeModels: models.length,
      permissionsToCreate:
        targetMode === ApplicationAccessMode.RBAC
          ? expectedPermissions.filter((code) => !existingPermissions.has(code))
              .length
          : 0,
      permissionsToReactivate:
        targetMode === ApplicationAccessMode.RBAC
          ? expectedPermissions.filter(
              (code) => existingPermissions.get(code) === false,
            ).length
          : 0,
      systemRolesToCreate:
        targetMode === ApplicationAccessMode.RBAC
          ? systemRoleNames.filter((name) => !roleByName.has(name)).length
          : 0,
      systemRolesToReactivate:
        targetMode === ApplicationAccessMode.RBAC
          ? systemRoleNames.filter((name) => {
              const role = roleByName.get(name);
              return role && (!role.isActive || role.deletedAt !== null);
            }).length
          : 0,
      membershipsToAssignDefaultRole:
        targetMode === ApplicationAccessMode.RBAC
          ? memberships.filter(({ roles: assigned }) => !assigned.length).length
          : 0,
      retainedRbacConfiguration: {
        permissions: permissions.length,
        roles: roles.length,
        assignments,
        capabilityRoleBindings,
      },
      permissionPolicyPaths: policyPaths,
      blockers,
    };
  }

  token(impact: Record<string, unknown>) {
    return createHash('sha256').update(JSON.stringify(impact)).digest('hex');
  }

  private async policyPaths(
    db: AccessModeDb | PrismaService,
    state: ApplicationAccessModeState,
  ) {
    const [panels, pages, components, published] = await Promise.all([
      db.applicationPanel.findMany({
        where: { applicationId: state.id },
        select: { id: true, accessPolicy: true },
      }),
      db.builderPage.findMany({
        where: { applicationId: state.id, deletedAt: null },
        select: { id: true, accessPolicy: true },
      }),
      db.builderComponent.findMany({
        where: { applicationId: state.id, deletedAt: null },
        select: { id: true, accessPolicy: true, config: true },
      }),
      state.publishedVersion > 0
        ? db.publishedVersion.findUnique({
            where: {
              applicationId_version: {
                applicationId: state.id,
                version: state.publishedVersion,
              },
            },
            select: { snapshot: true },
          })
        : Promise.resolve(null),
    ]);
    const paths = [
      ...panels.flatMap(({ id, accessPolicy }) =>
        this.uiPolicy.requiresPermissions(accessPolicy)
          ? [`draft.panels.${id}.accessPolicy`]
          : [],
      ),
      ...pages.flatMap(({ id, accessPolicy }) =>
        this.uiPolicy.requiresPermissions(accessPolicy)
          ? [`draft.pages.${id}.accessPolicy`]
          : [],
      ),
      ...components.flatMap(({ id, accessPolicy, config }) => [
        ...(this.uiPolicy.requiresPermissions(accessPolicy)
          ? [`draft.components.${id}.accessPolicy`]
          : []),
        ...this.uiPolicy
          .actionPolicies(config)
          .filter(({ policy }) => this.uiPolicy.requiresPermissions(policy))
          .map(({ path }) => `draft.components.${id}.config.${path}`),
      ]),
      ...this.snapshotPolicyPaths(published?.snapshot),
    ];
    return [...new Set(paths)].sort();
  }

  private snapshotPolicyPaths(value: unknown) {
    const snapshot = this.record(value);
    return [
      ...this.array(snapshot.panels).flatMap((value) => {
        const panel = this.record(value);
        return this.uiPolicy.requiresPermissions(panel.accessPolicy)
          ? [`published.panels.${String(panel.id)}.accessPolicy`]
          : [];
      }),
      ...this.array(snapshot.pages).flatMap((value) => {
        const page = this.record(value);
        const pageId = String(page.id);
        return [
          ...(this.uiPolicy.requiresPermissions(page.accessPolicy)
            ? [`published.pages.${pageId}.accessPolicy`]
            : []),
          ...this.array(page.components).flatMap((value) => {
            const component = this.record(value);
            const componentId = String(component.id);
            return [
              ...(this.uiPolicy.requiresPermissions(component.accessPolicy)
                ? [
                    `published.pages.${pageId}.components.${componentId}.accessPolicy`,
                  ]
                : []),
              ...this.uiPolicy
                .actionPolicies(component.config)
                .filter(({ policy }) =>
                  this.uiPolicy.requiresPermissions(policy),
                )
                .map(
                  ({ path }) =>
                    `published.pages.${pageId}.components.${componentId}.config.${path}`,
                ),
            ];
          }),
        ];
      }),
    ];
  }

  private record(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private array(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
  }
}
