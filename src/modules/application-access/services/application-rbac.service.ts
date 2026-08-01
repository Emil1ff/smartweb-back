import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApplicationCapabilityStatus,
  ApplicationMemberRole,
  ApplicationMembershipStatus,
  ApplicationRecordScope,
  Prisma,
} from '@prisma/client';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';
import {
  CreateApplicationRoleDto,
  ReplaceApplicationMemberRolesDto,
  ReplaceApplicationRolePermissionsDto,
  UpdateApplicationRoleDto,
} from '@/modules/application-access/dto/application-access.dto';
import { ApplicationAccessPolicyService } from '@/modules/application-access/policies/application-access-policy.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';

const roleInclude = {
  permissions: {
    include: {
      permission: {
        select: { id: true, code: true, name: true, isActive: true },
      },
    },
  },
  _count: {
    select: { memberships: true, invitations: true, panels: true },
  },
} as const;

@Injectable()
export class ApplicationRbacService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ApplicationAccessPolicyService,
    private readonly mutation: ApplicationMutationService,
  ) {}

  async permissions(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
  ) {
    await this.policy.requireRbacOwner(actor, applicationId);
    const [permissions, models, components] = await Promise.all([
      this.prisma.applicationPermission.findMany({
        where: { applicationId, isActive: true },
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          code: true,
          name: true,
          description: true,
          isSystem: true,
          version: true,
        },
      }),
      this.prisma.dataModel.findMany({
        where: { applicationId, deletedAt: null },
        select: { id: true, key: true, name: true, pluralName: true },
      }),
      this.prisma.builderComponent.findMany({
        where: {
          applicationId,
          deletedAt: null,
          page: { deletedAt: null },
        },
        select: {
          id: true,
          key: true,
          type: true,
          binding: true,
          page: {
            select: {
              id: true,
              name: true,
              slug: true,
              panel: {
                select: { id: true, name: true, slug: true },
              },
            },
          },
        },
      }),
    ]);
    const modelByKey = new Map(models.map((model) => [model.key, model]));
    const usagesByModelId = new Map<string, Array<Record<string, unknown>>>();
    for (const component of components) {
      const binding = this.jsonRecord(component.binding);
      const modelId =
        typeof binding.modelId === 'string' ? binding.modelId : undefined;
      if (!modelId) continue;
      const usages = usagesByModelId.get(modelId) ?? [];
      usages.push({
        panelId: component.page.panel.id,
        panelName: component.page.panel.name,
        panelSlug: component.page.panel.slug,
        pageId: component.page.id,
        pageName: component.page.name,
        pageSlug: component.page.slug,
        componentId: component.id,
        componentKey: component.key,
        componentType: component.type,
      });
      usagesByModelId.set(modelId, usages);
    }
    return this.response(lang, 'applicationAccess.permissions.retrieved', {
      permissions: permissions.map((permission) => {
        const separator = permission.code.lastIndexOf('.');
        const resourceKey =
          separator > 0 ? permission.code.slice(0, separator) : '';
        const operation =
          separator > 0 ? permission.code.slice(separator + 1) : '';
        const model = modelByKey.get(resourceKey);
        const uiUsages =
          model && operation === 'View'
            ? (usagesByModelId.get(model.id) ?? [])
            : [];
        return {
          ...permission,
          resource: model
            ? {
                type: 'MODEL',
                id: model.id,
                key: model.key,
                name: model.name,
                pluralName: model.pluralName,
              }
            : { type: 'SYSTEM', key: resourceKey || permission.code },
          operation,
          uiUsages,
          uiUsageStatus: uiUsages.length ? 'BOUND' : 'UNBOUND',
        };
      }),
    });
  }

  async roles(lang: string, actor: AuthenticatedUser, applicationId: string) {
    await this.policy.requireRbacOwner(actor, applicationId);
    const roles = await this.prisma.applicationRole.findMany({
      where: { applicationId, deletedAt: null },
      include: roleInclude,
      orderBy: [{ priority: 'desc' }, { name: 'asc' }, { id: 'asc' }],
    });
    return this.response(lang, 'applicationAccess.roles.retrieved', {
      roles: roles.map((role) => this.mapRole(role)),
    });
  }

  async createRole(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: CreateApplicationRoleDto,
  ) {
    const application = await this.policy.requireRbacOwner(
      actor,
      applicationId,
    );
    const name = dto.name.trim();
    const normalizedName = this.normalize(name);
    this.assertName(normalizedName);
    try {
      const role = await this.prisma.$transaction(async (tx) => {
        await this.lockApplication(tx, applicationId);
        const created = await tx.applicationRole.create({
          data: {
            applicationId,
            name,
            normalizedName,
            description: dto.description?.trim() || null,
            priority: dto.priority,
          },
          include: roleInclude,
        });
        await this.changed(
          tx,
          application.workspaceId,
          actor.id,
          'CREATED',
          created.id,
          {
            name: created.name,
            priority: created.priority,
          },
        );
        return created;
      });
      return this.response(lang, 'applicationAccess.role.created', {
        role: this.mapRole(role),
      });
    } catch (error) {
      this.mapUnique(error);
      throw error;
    }
  }

  async updateRole(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    roleId: string,
    dto: UpdateApplicationRoleDto,
  ) {
    const application = await this.policy.requireRbacOwner(
      actor,
      applicationId,
    );
    const before = await this.role(applicationId, roleId);
    this.assertMutable(before);
    const name = dto.name?.trim();
    const normalizedName = name ? this.normalize(name) : undefined;
    if (normalizedName) this.assertName(normalizedName);
    try {
      const role = await this.prisma.$transaction(async (tx) => {
        await this.lockApplication(tx, applicationId);
        const result = await tx.applicationRole.updateMany({
          where: {
            id: roleId,
            applicationId,
            version: dto.version,
            deletedAt: null,
          },
          data: {
            ...(name ? { name, normalizedName } : {}),
            ...(dto.description !== undefined
              ? { description: dto.description.trim() || null }
              : {}),
            ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
            version: { increment: 1 },
          },
        });
        this.assertVersion(result.count);
        const updated = await tx.applicationRole.findUniqueOrThrow({
          where: { id: roleId },
          include: roleInclude,
        });
        await this.changed(
          tx,
          application.workspaceId,
          actor.id,
          'UPDATED',
          roleId,
          {
            version: updated.version,
          },
        );
        return updated;
      });
      return this.response(lang, 'applicationAccess.role.updated', {
        role: this.mapRole(role),
      });
    } catch (error) {
      this.mapUnique(error);
      throw error;
    }
  }

  async deleteRole(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    roleId: string,
  ) {
    const application = await this.policy.requireRbacOwner(
      actor,
      applicationId,
    );
    const role = await this.role(applicationId, roleId);
    this.assertMutable(role);
    if (role._count.panels)
      throw new ConflictException({
        code: 'APPLICATION_PANEL_ROLE_IN_USE',
        message: 'A role used by a panel audience cannot be deleted.',
      });
    await this.prisma.$transaction(async (tx) => {
      await this.lockApplication(tx, applicationId);
      const capabilityBindingCount = await tx.applicationCapabilityRole.count({
        where: {
          applicationId,
          roleId,
          capability: {
            status: { not: ApplicationCapabilityStatus.UNINSTALLED },
          },
        },
      });
      if (capabilityBindingCount)
        throw new ConflictException({
          code: 'APPLICATION_ROLE_CAPABILITY_BINDING_IN_USE',
          message:
            'A role used by an installed application capability cannot be deleted or deactivated.',
        });
      const assignmentCount = await tx.applicationRoleAssignment.count({
        where: { roleId },
      });
      if (assignmentCount)
        throw new ConflictException({
          code: 'APPLICATION_ROLE_IN_USE',
          message: 'Assigned application role cannot be deleted.',
        });
      const deleted = await tx.applicationRole.updateMany({
        where: { id: roleId, applicationId, deletedAt: null },
        data: {
          isActive: false,
          deletedAt: new Date(),
          version: { increment: 1 },
        },
      });
      if (!deleted.count)
        throw new ConflictException({
          code: 'APPLICATION_ROLE_CHANGED',
          message: 'Application role changed before this request.',
        });
      await this.changed(
        tx,
        application.workspaceId,
        actor.id,
        'DELETED',
        roleId,
        {
          name: role.name,
        },
      );
    });
    return this.response(lang, 'applicationAccess.role.deleted', {
      id: roleId,
    });
  }

  async replacePermissions(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    roleId: string,
    dto: ReplaceApplicationRolePermissionsDto,
  ) {
    const application = await this.policy.requireRbacOwner(
      actor,
      applicationId,
    );
    const role = await this.role(applicationId, roleId);
    this.assertMutable(role);
    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockApplication(tx, applicationId);
      await this.lockRole(tx, roleId);
      const distinctPermissions = await tx.applicationPermission.count({
        where: {
          applicationId,
          id: { in: dto.permissionIds },
          isActive: true,
        },
      });
      if (distinctPermissions !== dto.permissionIds.length)
        throw new NotFoundException({
          code: 'APPLICATION_PERMISSION_NOT_FOUND',
          message: 'One or more application permissions were not found.',
        });
      const scopeEntries = Object.entries(dto.recordScopes ?? {});
      if (
        scopeEntries.some(
          ([permissionId, scope]) =>
            !dto.permissionIds.includes(permissionId) ||
            !Object.values(ApplicationRecordScope).includes(scope),
        )
      )
        throw new BadRequestException({
          code: 'APPLICATION_RECORD_SCOPE_INVALID',
          message:
            'Record scopes must reference selected permissions and use ALL, OWN or ASSIGNED.',
        });
      const version = await tx.applicationRole.updateMany({
        where: {
          id: roleId,
          applicationId,
          version: dto.version,
          deletedAt: null,
        },
        data: { version: { increment: 1 } },
      });
      this.assertVersion(version.count);
      await tx.applicationRolePermission.deleteMany({ where: { roleId } });
      if (dto.permissionIds.length)
        await tx.applicationRolePermission.createMany({
          data: dto.permissionIds.map((permissionId) => ({
            roleId,
            permissionId,
            grantedBy: actor.id,
            recordScope: dto.recordScopes?.[permissionId],
          })),
        });
      await this.changed(
        tx,
        application.workspaceId,
        actor.id,
        'PERMISSIONS_UPDATED',
        roleId,
        {
          permissionIds: dto.permissionIds,
          recordScopes: dto.recordScopes ?? {},
        },
      );
      return tx.applicationRole.findUniqueOrThrow({
        where: { id: roleId },
        include: roleInclude,
      });
    });
    return this.response(lang, 'applicationAccess.role.permissions.updated', {
      role: this.mapRole(updated),
    });
  }

  async replaceMemberRoles(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    membershipId: string,
    dto: ReplaceApplicationMemberRolesDto,
  ) {
    const application = await this.policy.requireRbacOwner(
      actor,
      applicationId,
    );
    const membership = await this.prisma.applicationMembership.findFirst({
      where: { id: membershipId, applicationId, deletedAt: null },
    });
    if (!membership)
      throw new NotFoundException({
        code: 'APPLICATION_MEMBERSHIP_NOT_FOUND',
        message: 'Application membership was not found.',
      });
    if (membership.role === ApplicationMemberRole.OWNER)
      throw new ForbiddenException({
        code: 'APPLICATION_OWNER_ROLES_VIRTUAL',
        message: 'Application owner access is virtual and cannot be replaced.',
      });
    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockApplication(tx, applicationId);
      const distinctRoles = await tx.applicationRole.count({
        where: {
          applicationId,
          id: { in: dto.roleIds },
          isActive: true,
          isOwner: false,
          deletedAt: null,
        },
      });
      if (distinctRoles !== dto.roleIds.length)
        throw new NotFoundException({
          code: 'APPLICATION_ROLE_NOT_FOUND',
          message: 'One or more application roles were not found.',
        });
      const version = await tx.applicationMembership.updateMany({
        where: {
          id: membershipId,
          applicationId,
          version: dto.version,
          status: ApplicationMembershipStatus.ACTIVE,
          deletedAt: null,
        },
        data: { version: { increment: 1 } },
      });
      this.assertVersion(
        version.count,
        'APPLICATION_MEMBERSHIP_VERSION_CONFLICT',
      );
      await tx.applicationRoleAssignment.deleteMany({
        where: { membershipId },
      });
      if (dto.roleIds.length)
        await tx.applicationRoleAssignment.createMany({
          data: dto.roleIds.map((roleId) => ({
            membershipId,
            roleId,
            assignedBy: actor.id,
          })),
        });
      await this.changed(
        tx,
        application.workspaceId,
        actor.id,
        'MEMBER_ROLES_UPDATED',
        membershipId,
        {
          userId: membership.userId,
          roleIds: dto.roleIds,
        },
      );
      return tx.applicationMembership.findUniqueOrThrow({
        where: { id: membershipId },
        include: {
          roles: {
            include: {
              role: {
                select: {
                  id: true,
                  name: true,
                  priority: true,
                  isDefault: true,
                },
              },
            },
          },
        },
      });
    });
    return this.response(lang, 'applicationAccess.member.roles.updated', {
      membership: {
        ...updated,
        roles: updated.roles.map(({ role }) => role),
      },
    });
  }

  private role(applicationId: string, roleId: string) {
    return this.prisma.applicationRole
      .findFirst({
        where: { id: roleId, applicationId, deletedAt: null },
        include: roleInclude,
      })
      .then((role) => {
        if (!role)
          throw new NotFoundException({
            code: 'APPLICATION_ROLE_NOT_FOUND',
            message: 'Application role was not found.',
          });
        return role;
      });
  }

  private assertMutable(role: {
    isSystem: boolean;
    isOwner: boolean;
    isDefault: boolean;
  }) {
    if (role.isSystem || role.isOwner || role.isDefault)
      throw new ForbiddenException({
        code: 'APPLICATION_SYSTEM_ROLE_IMMUTABLE',
        message: 'System, owner and default application roles are immutable.',
      });
  }

  private assertName(normalizedName: string) {
    if (!normalizedName || normalizedName.startsWith('APPLICATION_'))
      throw new ForbiddenException({
        code: 'APPLICATION_ROLE_NAME_RESERVED',
        message: 'Application role name is empty or reserved.',
      });
  }

  private normalize(value: string) {
    return value.trim().replace(/\s+/g, '_').toLocaleUpperCase('en-US');
  }

  private jsonRecord(
    value: Prisma.JsonValue,
  ): Record<string, Prisma.JsonValue> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, Prisma.JsonValue>)
      : {};
  }

  private mapRole(
    role: Prisma.ApplicationRoleGetPayload<{ include: typeof roleInclude }>,
  ) {
    return {
      ...role,
      permissions: role.permissions.map(({ permission, recordScope }) => ({
        ...permission,
        recordScope,
      })),
    };
  }

  private assertVersion(
    count: number,
    code = 'APPLICATION_ROLE_VERSION_CONFLICT',
  ) {
    if (!count)
      throw new ConflictException({
        code,
        message: 'Resource changed before this request.',
      });
  }

  private async lockRole(tx: Prisma.TransactionClient, roleId: string) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "ApplicationRole" WHERE "id" = ${roleId}::uuid FOR UPDATE
    `;
    if (!rows.length)
      throw new NotFoundException({
        code: 'APPLICATION_ROLE_NOT_FOUND',
        message: 'Application role was not found.',
      });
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

  private async changed(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    actorId: string,
    action: string,
    resourceId: string,
    newValue: Prisma.InputJsonObject,
  ) {
    const isMemberRoles = action === 'MEMBER_ROLES_UPDATED';
    const resource = isMemberRoles
      ? 'ApplicationMembership'
      : 'ApplicationRole';
    await this.mutation.audit(tx, {
      actorId,
      workspaceId,
      action: isMemberRoles
        ? 'APPLICATION_MEMBER_ROLES_UPDATED'
        : `APPLICATION_ROLE_${action}`,
      resource,
      resourceId,
      newValue,
    });
    await this.mutation.event(
      tx,
      `application.rbac.${action.toLocaleLowerCase('en-US').replaceAll('_', '.')}.v1`,
      resource,
      resourceId,
      { workspaceId, actorId, ...newValue },
    );
  }

  private mapUnique(error: unknown) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    )
      throw new ConflictException({
        code: 'APPLICATION_ROLE_NAME_EXISTS',
        message: 'Application role name already exists.',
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
      domain: 'application-access',
    });
  }
}
