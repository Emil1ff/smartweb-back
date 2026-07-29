import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  ApplicationMemberRole,
  ApplicationMembershipStatus,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';

type CreatePrincipalInput = {
  actor: AuthenticatedUser;
  applicationId: string;
  membershipUserId?: string;
  manager: boolean;
  requestedOwnerId?: string;
  requestedAssigneeId?: string;
};

@Injectable()
export class RecordPrincipalService {
  constructor(private readonly prisma: PrismaService) {}

  async resolveCreate(input: CreatePrincipalInput) {
    const memberDefault =
      input.membershipUserId === input.actor.id ? input.actor.id : undefined;
    if (!memberDefault && !input.actor.isRoot)
      throw new ForbiddenException({
        code: 'APPLICATION_MEMBERSHIP_REQUIRED',
        message: 'Active application membership is required to create records.',
      });

    const needsTenantDefault =
      !memberDefault &&
      (!input.manager || !input.requestedOwnerId || !input.requestedAssigneeId);
    const tenantDefault =
      memberDefault ??
      (needsTenantDefault
        ? await this.activeOwner(input.applicationId)
        : undefined);
    const ownerId =
      input.manager && input.requestedOwnerId
        ? input.requestedOwnerId
        : tenantDefault;
    const assignedTo =
      input.manager && input.requestedAssigneeId
        ? input.requestedAssigneeId
        : tenantDefault;

    if (!ownerId || !assignedTo)
      throw new ConflictException({
        code: 'APPLICATION_ACTIVE_OWNER_REQUIRED',
        message: 'An active application owner is required to create records.',
      });
    await this.assertActive(input.applicationId, [ownerId, assignedTo]);
    return { ownerId, assignedTo };
  }

  async assertActive(applicationId: string, userIds: string[]) {
    const ids = [...new Set(userIds)];
    if (!ids.length) return;
    const count = await this.prisma.applicationMembership.count({
      where: {
        applicationId,
        userId: { in: ids },
        status: ApplicationMembershipStatus.ACTIVE,
        deletedAt: null,
        user: { isActive: true, deletedAt: null },
      },
    });
    if (count !== ids.length)
      throw new ConflictException({
        code: 'RECORD_PRINCIPAL_SCOPE_INVALID',
        message:
          'Selected record principals must be active application members.',
      });
  }

  private async activeOwner(applicationId: string) {
    const membership = await this.prisma.applicationMembership.findFirst({
      where: {
        applicationId,
        role: ApplicationMemberRole.OWNER,
        status: ApplicationMembershipStatus.ACTIVE,
        deletedAt: null,
        user: { isActive: true, deletedAt: null },
      },
      select: { userId: true },
      orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
    });
    if (!membership)
      throw new ConflictException({
        code: 'APPLICATION_ACTIVE_OWNER_REQUIRED',
        message: 'An active application owner is required to create records.',
      });
    return membership.userId;
  }
}
