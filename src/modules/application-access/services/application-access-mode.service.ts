import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApplicationAccessMode,
  ApplicationMemberRole,
  ApplicationMembershipStatus,
  ApplicationPanelMode,
  BuilderPageStatus,
  BuilderPageType,
  Prisma,
} from '@prisma/client';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';
import {
  ChangeApplicationAccessModeDto,
  PreviewApplicationAccessModeDto,
} from '@/modules/application-access/dto/application-access.dto';
import { ApplicationAccessPolicyService } from '@/modules/application-access/policies/application-access-policy.service';
import {
  ApplicationAccessModeImpactService,
  type ApplicationAccessModeState,
} from '@/modules/application-access/services/application-access-mode-impact.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import {
  APPLICATION_OWNER_ONLY_POLICY,
  APPLICATION_SYSTEM_PAGE_BINDINGS,
  APPLICATION_SYSTEM_PERMISSIONS,
} from '@/modules/application-system/constants/application-system.constants';

@Injectable()
export class ApplicationAccessModeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly policy: ApplicationAccessPolicyService,
    private readonly impactService: ApplicationAccessModeImpactService,
    private readonly mutation: ApplicationMutationService,
  ) {}

  async preview(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: PreviewApplicationAccessModeDto,
  ) {
    await this.policy.requireOwner(actor, applicationId);
    const state = await this.impactService.state(this.prisma, applicationId);
    const impact = await this.impactService.calculate(
      this.prisma,
      state,
      dto.targetMode,
    );
    return this.response(lang, 'applicationAccess.mode.previewed', {
      impact,
      impactToken: this.impactService.token(impact),
      requiredConfirmation: this.confirmation(dto.targetMode),
    });
  }

  async change(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: ChangeApplicationAccessModeDto,
  ) {
    await this.policy.requireOwner(actor, applicationId);
    this.requireRecentAuth(actor);
    const result = await this.prisma.$transaction(async (tx) => {
      await this.lockApplication(tx, applicationId);
      const state = await this.impactService.state(tx, applicationId);
      this.assertRequest(state, dto);
      if (
        dto.targetMode === ApplicationAccessMode.SIMPLE &&
        state.panelMode === ApplicationPanelMode.MULTIPLE
      )
        throw new ConflictException({
          code: 'MULTI_PANEL_REQUIRES_RBAC',
          message:
            'Convert the application to a single panel before disabling RBAC.',
        });
      const impact = await this.impactService.calculate(
        tx,
        state,
        dto.targetMode,
      );
      if (this.impactService.token(impact) !== dto.impactToken)
        throw new ConflictException({
          code: 'APPLICATION_ACCESS_MODE_IMPACT_CHANGED',
          message: 'Access-mode impact changed. Request a new preview.',
        });
      if (dto.confirmation !== this.confirmation(dto.targetMode))
        throw new ConflictException({
          code: 'APPLICATION_ACCESS_MODE_CONFIRMATION_INVALID',
          message: 'Access-mode confirmation text is invalid.',
        });
      if (impact.blockers.length)
        throw new ConflictException({
          code: 'APPLICATION_ACCESS_MODE_BLOCKED',
          message: 'Resolve access-mode blockers before continuing.',
          errors: impact.blockers,
        });
      const bootstrap =
        dto.targetMode === ApplicationAccessMode.RBAC
          ? await this.enableRbac(tx, state, actor.id)
          : this.emptyBootstrap();
      const systemPages = await this.syncRbacSystemPages(
        tx,
        state.id,
        dto.targetMode,
      );
      await this.updateMode(tx, state, dto, actor.id);
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: state.workspaceId,
        action: 'APPLICATION_ACCESS_MODE_CHANGED',
        resource: 'Application',
        resourceId: applicationId,
        oldValue: { accessMode: state.accessMode },
        newValue: {
          accessMode: dto.targetMode,
          impact,
          bootstrap: { ...bootstrap, systemPages },
        },
      });
      await this.mutation.event(
        tx,
        'application.access-mode.changed.v1',
        'Application',
        applicationId,
        {
          applicationId,
          workspaceId: state.workspaceId,
          actorId: actor.id,
          previousMode: state.accessMode,
          accessMode: dto.targetMode,
          bootstrap: { ...bootstrap, systemPages },
        },
      );
      return {
        previousMode: state.accessMode,
        accessMode: dto.targetMode,
        bootstrap: { ...bootstrap, systemPages },
      };
    });
    return this.response(lang, 'applicationAccess.mode.changed', result);
  }

  private assertRequest(
    state: ApplicationAccessModeState,
    dto: ChangeApplicationAccessModeDto,
  ) {
    if (state.version !== dto.expectedVersion)
      throw new ConflictException({
        code: 'APPLICATION_VERSION_CONFLICT',
        message: 'Application changed after the access-mode preview.',
      });
    if (state.accessMode === dto.targetMode)
      throw new ConflictException({
        code: 'APPLICATION_ACCESS_MODE_UNCHANGED',
        message: 'Application already uses the requested access mode.',
      });
  }

  private async updateMode(
    tx: Prisma.TransactionClient,
    state: ApplicationAccessModeState,
    dto: ChangeApplicationAccessModeDto,
    actorId: string,
  ) {
    const updated = await tx.application.updateMany({
      where: {
        id: state.id,
        version: dto.expectedVersion,
        accessMode: state.accessMode,
        deletedAt: null,
      },
      data: { accessMode: dto.targetMode, version: { increment: 1 } },
    });
    if (!updated.count)
      throw new ConflictException({
        code: 'APPLICATION_VERSION_CONFLICT',
        message: 'Application changed during access-mode migration.',
      });
    await tx.applicationDraft.update({
      where: { applicationId: state.id },
      data: {
        revision: { increment: 1 },
        updatedBy: actorId,
        lastValidation: Prisma.JsonNull,
        lastValidatedAt: null,
        lastValidationValid: null,
      },
    });
  }

  private async enableRbac(
    tx: Prisma.TransactionClient,
    state: ApplicationAccessModeState,
    actorId: string,
  ) {
    const models = await tx.dataModel.findMany({
      where: { applicationId: state.id, deletedAt: null },
      select: { key: true, pluralName: true },
    });
    const permissionData = [
      {
        applicationId: state.id,
        ...APPLICATION_SYSTEM_PERMISSIONS.AUDIT_VIEW,
        isSystem: true,
      },
      ...models.flatMap(({ key, pluralName }) =>
        ['View', 'Create', 'Update', 'Delete', 'Export'].map((action) => ({
          applicationId: state.id,
          code: `${key}.${action}`,
          name: `${pluralName} ${action}`,
          description: `${action} access for the ${pluralName} model.`,
          isSystem: true,
        })),
      ),
    ];
    const permissionReactivation = await tx.applicationPermission.updateMany({
      where: {
        applicationId: state.id,
        code: { in: permissionData.map(({ code }) => code) },
        isActive: false,
      },
      data: { isActive: true, version: { increment: 1 } },
    });
    const permissionResult = await tx.applicationPermission.createMany({
      data: permissionData,
      skipDuplicates: true,
    });
    const systemNames = ['APPLICATION_OWNER', 'APPLICATION_USER'];
    const beforeRoles = await tx.applicationRole.count({
      where: { applicationId: state.id, normalizedName: { in: systemNames } },
    });
    const inactiveSystemRoles = await tx.applicationRole.count({
      where: {
        applicationId: state.id,
        normalizedName: { in: systemNames },
        OR: [{ isActive: false }, { deletedAt: { not: null } }],
      },
    });
    await this.upsertOwnerRole(tx, state.id);
    const defaultRoleId = await this.upsertDefaultRole(tx, state.id);
    const unassigned = await tx.applicationMembership.findMany({
      where: {
        applicationId: state.id,
        role: ApplicationMemberRole.USER,
        status: ApplicationMembershipStatus.ACTIVE,
        deletedAt: null,
        roles: { none: {} },
      },
      select: { id: true },
    });
    const assignmentResult = await tx.applicationRoleAssignment.createMany({
      data: unassigned.map(({ id }) => ({
        membershipId: id,
        roleId: defaultRoleId,
        assignedBy: actorId,
      })),
      skipDuplicates: true,
    });
    const panelAudience = await this.bootstrapPanelAudience(
      tx,
      state,
      defaultRoleId,
      actorId,
    );
    return {
      permissionsCreated: permissionResult.count,
      permissionsReactivated: permissionReactivation.count,
      rolesCreated: Math.max(0, 2 - beforeRoles),
      rolesReactivated: inactiveSystemRoles,
      assignmentsCreated: assignmentResult.count,
      panelRolesCreated: panelAudience.rolesCreated,
      panelAudienceLinksCreated: panelAudience.linksCreated,
    };
  }

  private async bootstrapPanelAudience(
    tx: Prisma.TransactionClient,
    state: ApplicationAccessModeState,
    defaultRoleId: string,
    actorId: string,
  ) {
    const panels = await tx.applicationPanel.findMany({
      where: { applicationId: state.id },
      select: { id: true, key: true, name: true },
      orderBy: [{ order: 'asc' }, { id: 'asc' }],
    });
    let rolesCreated = 0;
    let linksCreated = 0;
    for (const panel of panels) {
      let roleId = defaultRoleId;
      if (state.panelMode === ApplicationPanelMode.MULTIPLE) {
        const normalizedName = `PANEL_${panel.key.toLocaleUpperCase('en-US')}`;
        const existing = await tx.applicationRole.findUnique({
          where: {
            applicationId_normalizedName: {
              applicationId: state.id,
              normalizedName,
            },
          },
          select: { id: true },
        });
        if (existing) roleId = existing.id;
        else {
          const role = await tx.applicationRole.create({
            data: {
              applicationId: state.id,
              name: panel.name,
              normalizedName,
              description: `Automatically created audience role for ${panel.name}.`,
              priority: 100,
            },
            select: { id: true },
          });
          roleId = role.id;
          rolesCreated += 1;
        }
      }
      const link = await tx.applicationPanelRole.createMany({
        data: [{ panelId: panel.id, roleId, assignedBy: actorId }],
        skipDuplicates: true,
      });
      linksCreated += link.count;
    }
    return { rolesCreated, linksCreated };
  }

  private async upsertOwnerRole(
    tx: Prisma.TransactionClient,
    applicationId: string,
  ) {
    await tx.applicationRole.upsert({
      where: {
        applicationId_normalizedName: {
          applicationId,
          normalizedName: 'APPLICATION_OWNER',
        },
      },
      create: {
        applicationId,
        name: 'Application Owner',
        normalizedName: 'APPLICATION_OWNER',
        description: 'Virtual owner role with application-wide access.',
        priority: 1000,
        isSystem: true,
        isOwner: true,
      },
      update: {
        isActive: true,
        deletedAt: null,
        isSystem: true,
        isOwner: true,
        priority: 1000,
      },
    });
  }

  private async upsertDefaultRole(
    tx: Prisma.TransactionClient,
    applicationId: string,
  ) {
    const role = await tx.applicationRole.upsert({
      where: {
        applicationId_normalizedName: {
          applicationId,
          normalizedName: 'APPLICATION_USER',
        },
      },
      create: {
        applicationId,
        name: 'Application User',
        normalizedName: 'APPLICATION_USER',
        description: 'Default role assigned to application users.',
        isSystem: true,
        isDefault: true,
      },
      update: {
        isActive: true,
        deletedAt: null,
        isSystem: true,
        isDefault: true,
      },
      select: { id: true },
    });
    return role.id;
  }

  private async syncRbacSystemPages(
    tx: Prisma.TransactionClient,
    applicationId: string,
    targetMode: ApplicationAccessMode,
  ) {
    const panels = await tx.applicationPanel.findMany({
      where: { applicationId },
      select: { id: true, key: true },
      orderBy: [{ order: 'asc' }, { id: 'asc' }],
    });
    if (targetMode === ApplicationAccessMode.SIMPLE) {
      const removed = await tx.builderPage.updateMany({
        where: {
          applicationId,
          slug: { in: ['users', 'roles'] },
          type: BuilderPageType.SYSTEM,
          deletedAt: null,
        },
        data: { deletedAt: new Date(), version: { increment: 1 } },
      });
      return { created: 0, restored: 0, removed: removed.count };
    }

    let created = 0;
    let restored = 0;
    for (const panel of panels) {
      const pageCount = await tx.builderPage.count({
        where: { panelId: panel.id, deletedAt: null },
      });
      for (const [offset, definition] of [
        {
          key: 'users',
          name: 'Users',
          slug: 'users',
          binding: APPLICATION_SYSTEM_PAGE_BINDINGS.members,
        },
        {
          key: 'roles',
          name: 'Roles and permissions',
          slug: 'roles',
          binding: APPLICATION_SYSTEM_PAGE_BINDINGS.access,
        },
      ].entries()) {
        const existing = await tx.builderPage.findUnique({
          where: {
            panelId_slug: { panelId: panel.id, slug: definition.slug },
          },
          select: { id: true, deletedAt: true },
        });
        if (existing) {
          await tx.builderPage.update({
            where: { id: existing.id },
            data: {
              deletedAt: null,
              name: definition.name,
              type: BuilderPageType.SYSTEM,
              status: BuilderPageStatus.DRAFT,
              presentation: {
                version: 1,
                systemBinding: definition.binding,
              },
              accessPolicy: APPLICATION_OWNER_ONLY_POLICY,
              isSystem: true,
              version: { increment: 1 },
            },
          });
          if (existing.deletedAt) restored += 1;
          continue;
        }
        await tx.builderPage.create({
          data: {
            applicationId,
            panelId: panel.id,
            key: `${panel.key}_${definition.key}`,
            name: definition.name,
            slug: definition.slug,
            type: BuilderPageType.SYSTEM,
            status: BuilderPageStatus.DRAFT,
            layout: { version: 1, grid: { columns: 12 } },
            presentation: {
              version: 1,
              systemBinding: definition.binding,
            },
            accessPolicy: APPLICATION_OWNER_ONLY_POLICY,
            order: pageCount + offset,
            isSystem: true,
          },
        });
        created += 1;
      }
    }
    return { created, restored, removed: 0 };
  }

  private async lockApplication(
    tx: Prisma.TransactionClient,
    applicationId: string,
  ) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Application"
      WHERE "id" = ${applicationId}::uuid AND "deletedAt" IS NULL
      FOR UPDATE
    `;
    if (!rows.length)
      throw new NotFoundException({
        code: 'APPLICATION_NOT_FOUND',
        message: 'Application was not found.',
      });
  }

  private requireRecentAuth(actor: AuthenticatedUser) {
    const seconds = Number(
      this.config.get<string>('TWO_FACTOR_RECENT_AUTH_SECONDS', '600'),
    );
    if (Date.now() - actor.authenticatedAt.getTime() > seconds * 1000)
      throw new UnauthorizedException({
        code: 'AUTH_RECENT_LOGIN_REQUIRED',
        message: 'Recent authentication is required.',
      });
  }

  private confirmation(mode: ApplicationAccessMode) {
    return mode === ApplicationAccessMode.RBAC
      ? 'ENABLE_RBAC'
      : 'ENABLE_SIMPLE';
  }

  private emptyBootstrap() {
    return {
      permissionsCreated: 0,
      permissionsReactivated: 0,
      rolesCreated: 0,
      rolesReactivated: 0,
      assignmentsCreated: 0,
    };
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
      domain: 'application-access',
    });
  }
}
