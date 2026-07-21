import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import {
  buildLocalizedResponse,
  resolveLanguage,
  type TranslationKey,
} from '@/common/i18n/translations';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import { PrismaService } from '@/database/prisma.service';
import { AuthzCacheService } from '@/modules/permissions/services/authz-cache.service';
import { PermissionCatalogSupportService } from '@/modules/permissions/services/permission-catalog-support.service';
import {
  CreateRoleDto,
  ListRolesDto,
  UpdateRoleDto,
} from '@/modules/roles/dto/role.dto';

const roleInclude = {
  _count: { select: { users: true, permissions: true } },
} as const;
type RoleWithCount = Prisma.RoleGetPayload<{ include: typeof roleInclude }>;

@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: AuthzCacheService,
    private readonly support: PermissionCatalogSupportService,
    private readonly context: RequestContextService,
  ) {}

  async list(lang: string, query: ListRolesDto) {
    const rows = await this.prisma.role.findMany({
      where: {
        ...(query.includeInactive ? {} : { isActive: true }),
        ...(query.search
          ? {
              OR: [
                {
                  name: {
                    contains: query.search,
                    mode: 'insensitive' as const,
                  },
                },
                {
                  normalizedName: {
                    contains: query.search,
                    mode: 'insensitive' as const,
                  },
                },
              ],
            }
          : {}),
      },
      include: roleInclude,
      orderBy: [{ priority: 'desc' }, { id: 'asc' }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > query.limit;
    const page = rows.slice(0, query.limit);
    return this.response(lang, 'roles.list.retrieved', {
      roles: page.map(this.map),
      pagination: {
        limit: query.limit,
        hasMore,
        nextCursor: hasMore ? page.at(-1)?.id : null,
      },
    });
  }

  async get(lang: string, id: string) {
    return this.response(lang, 'roles.detail.retrieved', {
      role: this.map(await this.require(id)),
    });
  }

  async users(lang: string, id: string) {
    await this.require(id);
    const assignments = await this.prisma.userRole.findMany({
      where: { roleId: id, user: { deletedAt: null } },
      select: {
        assignedAt: true,
        assignedBy: true,
        user: {
          select: { id: true, username: true, email: true, isActive: true },
        },
      },
      orderBy: { assignedAt: 'desc' },
    });
    return this.response(lang, 'roles.users.retrieved', {
      users: assignments.map(({ user, ...assignment }) => ({
        ...user,
        ...assignment,
      })),
    });
  }

  async create(lang: string, actor: AuthenticatedUser, dto: CreateRoleDto) {
    await this.assertPriority(actor, dto.priority);
    const normalizedName = this.normalize(dto.name);
    if (normalizedName === 'ROOT')
      throw new ForbiddenException({
        code: 'ROLE_ROOT_RESERVED',
        message: 'Root role name is reserved.',
      });
    try {
      const role = await this.prisma.$transaction(async (tx) => {
        const created = await tx.role.create({
          data: { ...dto, name: dto.name.trim(), normalizedName },
        });
        await this.audit(
          tx,
          actor.id,
          'ROLE_CREATED',
          created.id,
          undefined,
          created,
        );
        await this.support.outbox(
          tx,
          'iam.role.created.v1',
          'Role',
          created.id,
          { id: created.id, normalizedName },
        );
        return tx.role.findUniqueOrThrow({
          where: { id: created.id },
          include: roleInclude,
        });
      });
      return this.response(lang, 'roles.created', { role: this.map(role) });
    } catch (error) {
      this.mapUnique(error);
      throw error;
    }
  }

  async update(
    lang: string,
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateRoleDto,
  ) {
    const before = await this.require(id);
    this.assertMutable(before);
    await this.assertPriority(actor, dto.priority ?? before.priority);
    const { version, ...input } = dto;
    const data = {
      ...input,
      ...(input.name
        ? {
            name: input.name.trim(),
            normalizedName: this.normalize(input.name),
          }
        : {}),
      version: { increment: 1 },
    };
    if ('normalizedName' in data && data.normalizedName === 'ROOT')
      throw new ForbiddenException({
        code: 'ROLE_ROOT_RESERVED',
        message: 'Root role name is reserved.',
      });
    try {
      const role = await this.prisma.$transaction(async (tx) => {
        const result = await tx.role.updateMany({
          where: { id, version },
          data,
        });
        if (!result.count)
          throw new ConflictException({
            code: 'RESOURCE_VERSION_CONFLICT',
            message: 'Role was changed by another request.',
          });
        const updated = await tx.role.findUniqueOrThrow({
          where: { id },
          include: roleInclude,
        });
        await this.audit(tx, actor.id, 'ROLE_UPDATED', id, before, updated);
        await this.support.outbox(tx, 'iam.role.updated.v1', 'Role', id, {
          id,
          version: version + 1,
        });
        return updated;
      });
      return this.response(lang, 'roles.updated', { role: this.map(role) });
    } catch (error) {
      this.mapUnique(error);
      throw error;
    }
  }

  async setStatus(
    lang: string,
    actor: AuthenticatedUser,
    id: string,
    isActive: boolean,
  ) {
    const before = await this.require(id);
    this.assertMutable(before);
    await this.assertPriority(actor, before.priority);
    if (!isActive && before.isDefault)
      throw new ConflictException({
        code: 'ROLE_DEFAULT_REQUIRED',
        message: 'The default role cannot be deactivated.',
      });
    const { role, userIds } = await this.prisma.$transaction(async (tx) => {
      const role = await tx.role.update({
        where: { id },
        data: { isActive, version: { increment: 1 } },
        include: roleInclude,
      });
      const assigned = await tx.userRole.findMany({
        where: { roleId: id },
        select: { userId: true },
      });
      const userIds = assigned.map((x) => x.userId);
      await this.audit(
        tx,
        actor.id,
        isActive ? 'ROLE_ACTIVATED' : 'ROLE_DEACTIVATED',
        id,
      );
      await this.support.outbox(
        tx,
        `iam.role.${isActive ? 'activated' : 'deactivated'}.v1`,
        'Role',
        id,
        { id, affectedUsers: userIds },
      );
      return { role, userIds };
    });
    await this.cache.invalidateMany(userIds);
    return this.response(
      lang,
      isActive ? 'roles.activated' : 'roles.deactivated',
      { role: this.map(role), affectedUsers: userIds.length },
    );
  }

  async remove(lang: string, actor: AuthenticatedUser, id: string) {
    const role = await this.require(id);
    this.assertMutable(role);
    await this.assertPriority(actor, role.priority);
    if (role.isDefault)
      throw new ConflictException({
        code: 'ROLE_DEFAULT_REQUIRED',
        message: 'The default role cannot be deleted.',
      });
    if (role._count.users)
      throw new ConflictException({
        code: 'ROLE_IN_USE',
        message: 'Deactivate or reassign users before deleting this role.',
      });
    await this.prisma.$transaction(async (tx) => {
      await this.audit(tx, actor.id, 'ROLE_DELETED', id, role);
      await this.support.outbox(tx, 'iam.role.deleted.v1', 'Role', id, { id });
      await tx.role.delete({ where: { id } });
    });
    return this.response(lang, 'roles.deleted', { id });
  }

  private async require(id: string) {
    const role = await this.prisma.role.findUnique({
      where: { id },
      include: roleInclude,
    });
    if (!role)
      throw new NotFoundException({
        code: 'ROLE_NOT_FOUND',
        message: 'Role was not found.',
      });
    return role;
  }
  private assertMutable(role: { isRoot: boolean; isSystem: boolean }) {
    if (role.isRoot)
      throw new ForbiddenException({
        code: 'ROLE_ROOT_IMMUTABLE',
        message: 'Root role cannot be changed.',
      });
    if (role.isSystem)
      throw new ForbiddenException({
        code: 'ROLE_SYSTEM_IMMUTABLE',
        message: 'System role cannot be changed through regular role CRUD.',
      });
  }
  private async assertPriority(actor: AuthenticatedUser, priority: number) {
    if (actor.isRoot) return;
    const roles = await this.prisma.userRole.findMany({
      where: { userId: actor.id, role: { isActive: true } },
      select: { role: { select: { priority: true } } },
    });
    const maximum = Math.max(0, ...roles.map((x) => x.role.priority));
    if (priority >= maximum)
      throw new ForbiddenException({
        code: 'ROLE_PRIORITY_FORBIDDEN',
        message: 'Role priority must be lower than your own maximum priority.',
      });
  }
  private normalize(name: string) {
    return name.trim().replace(/\s+/g, '_').toUpperCase();
  }
  private readonly map = (role: RoleWithCount) => {
    return {
      ...role,
      userCount: role._count.users,
      permissionCount: role.isRoot ? '*' : role._count.permissions,
      effectivePermissions: role.isRoot ? ['*'] : undefined,
    };
  };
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
  private audit(
    tx: Prisma.TransactionClient,
    actorId: string,
    action: string,
    id: string,
    oldValue?: Prisma.InputJsonValue,
    newValue?: Prisma.InputJsonValue,
  ) {
    return tx.auditLog.create({
      data: {
        userId: actorId,
        action,
        resource: 'Role',
        resourceId: id,
        oldValue,
        newValue,
        ipAddress: this.context.get()?.ip,
        status: 'SUCCESS',
      },
    });
  }
  private mapUnique(error: unknown): never | void {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    )
      throw new ConflictException({
        code: 'ROLE_NAME_EXISTS',
        message: 'A role with this name already exists.',
      });
  }
}
