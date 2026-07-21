import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import { PrismaService } from '@/database/prisma.service';
import type { Prisma } from '@prisma/client';

type TargetWithRoles = Awaited<ReturnType<UserPolicyService['getTarget']>>;

@Injectable()
export class UserPolicyService {
  constructor(private readonly prisma: PrismaService) {}

  async getTarget(userId: string, includeDeleted = false) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, ...(includeDeleted ? {} : { deletedAt: null }) },
      include: { roles: { include: { role: true } } },
    });
    if (!user)
      throw new NotFoundException({
        code: 'USER_NOT_FOUND',
        message: 'User was not found.',
      });
    return user;
  }

  async assertCanManage(
    actor: AuthenticatedUser,
    target: TargetWithRoles,
    options?: { allowSelf?: boolean },
  ) {
    if (!options?.allowSelf && actor.id === target.id)
      throw new ForbiddenException({
        code: 'USER_SELF_MUTATION_FORBIDDEN',
        message: 'You cannot perform this operation on your own account.',
      });

    const targetIsRoot = target.roles.some(({ role }) => role.isRoot);
    if (targetIsRoot && !actor.isRoot)
      throw new ForbiddenException({
        code: 'USER_ROOT_FORBIDDEN',
        message: 'Only a Root user can manage another Root user.',
      });
    if (actor.isRoot) return;

    const actorRecord = await this.prisma.user.findUnique({
      where: { id: actor.id },
      include: { roles: { include: { role: true } } },
    });
    const actorPriority = Math.max(
      0,
      ...(actorRecord?.roles.map(({ role }) => role.priority) ?? []),
    );
    const targetPriority = Math.max(
      0,
      ...target.roles.map(({ role }) => role.priority),
    );
    if (targetPriority >= actorPriority)
      throw new ForbiddenException({
        code: 'USER_PRIORITY_FORBIDDEN',
        message:
          'You cannot manage a user with an equal or higher role priority.',
      });
  }

  async assertAssignableRoles(actor: AuthenticatedUser, roleIds: string[]) {
    const roles = await this.prisma.role.findMany({
      where: { id: { in: roleIds }, isActive: true },
    });
    if (roles.length !== roleIds.length)
      throw new NotFoundException({
        code: 'ROLE_NOT_FOUND',
        message: 'One or more roles were not found.',
      });
    if (actor.isRoot) return roles;

    if (roles.some((role) => role.isRoot))
      throw new ForbiddenException({
        code: 'USER_ROOT_FORBIDDEN',
        message: 'Only a Root user can assign the Root role.',
      });
    const actorRecord = await this.prisma.user.findUnique({
      where: { id: actor.id },
      include: { roles: { include: { role: true } } },
    });
    const actorPriority = Math.max(
      0,
      ...(actorRecord?.roles.map(({ role }) => role.priority) ?? []),
    );
    if (roles.some((role) => role.priority >= actorPriority))
      throw new ForbiddenException({
        code: 'ROLE_PRIORITY_FORBIDDEN',
        message: 'You cannot assign a role with an equal or higher priority.',
      });
    return roles;
  }

  async assertNotLastRoot(target: TargetWithRoles, nextRoleIds?: string[]) {
    const rootRole = target.roles.find(({ role }) => role.isRoot)?.role;
    if (!rootRole) return;
    if (nextRoleIds?.includes(rootRole.id)) return;

    const activeRoots = await this.prisma.user.count({
      where: {
        deletedAt: null,
        isActive: true,
        roles: { some: { role: { isRoot: true } } },
      },
    });
    if (activeRoots <= 1)
      throw new ConflictException({
        code: 'USER_LAST_ROOT_REQUIRED',
        message: 'The last active Root user cannot be changed.',
      });
  }

  async assertNotLastRootLocked(
    tx: Prisma.TransactionClient,
    userId: string,
    nextRoleIds?: string[],
  ) {
    // A transaction-scoped global IAM lock serializes every operation that can
    // remove an active Root. Counting alone is unsafe under concurrent requests.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(72666762426001)`;
    const target = await tx.user.findUnique({
      where: { id: userId },
      include: { roles: { include: { role: true } } },
    });
    const rootRole = target?.roles.find(({ role }) => role.isRoot)?.role;
    if (!rootRole || nextRoleIds?.includes(rootRole.id)) return;
    const activeRoots = await tx.user.count({
      where: {
        deletedAt: null,
        isActive: true,
        isLocked: false,
        roles: { some: { role: { isRoot: true, isActive: true } } },
      },
    });
    if (activeRoots <= 1)
      throw new ConflictException({
        code: 'USER_LAST_ROOT_REQUIRED',
        message: 'The last active Root user cannot be changed.',
      });
  }
}
