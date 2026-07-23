import { Injectable, NotFoundException } from '@nestjs/common';
import {
  ApplicationRecordScope,
  DataOwnershipMode,
  Prisma,
  WorkspaceMemberRole,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';

@Injectable()
export class RecordAccessService {
  constructor(private readonly prisma: PrismaService) {}

  isManager(
    actor: AuthenticatedUser,
    role: string | undefined,
    recordScopes: ApplicationRecordScope[] = [],
  ) {
    return (
      actor.isRoot ||
      role === 'APPLICATION_OWNER' ||
      role === WorkspaceMemberRole.OWNER ||
      role === WorkspaceMemberRole.ADMIN ||
      recordScopes.includes(ApplicationRecordScope.ALL)
    );
  }

  scope(
    actor: AuthenticatedUser,
    role: string | undefined,
    ownershipMode: DataOwnershipMode,
    recordScopes: ApplicationRecordScope[] = [],
  ): Prisma.ApplicationRecordWhereInput {
    if (
      this.isManager(actor, role) ||
      recordScopes.includes(ApplicationRecordScope.ALL)
    )
      return {};
    const explicit = new Set(recordScopes);
    if (
      explicit.has(ApplicationRecordScope.OWN) &&
      explicit.has(ApplicationRecordScope.ASSIGNED)
    )
      return { OR: [{ ownerId: actor.id }, { assignedTo: actor.id }] };
    if (explicit.has(ApplicationRecordScope.OWN)) return { ownerId: actor.id };
    if (explicit.has(ApplicationRecordScope.ASSIGNED))
      return { assignedTo: actor.id };
    if (ownershipMode === DataOwnershipMode.SHARED) return {};
    if (ownershipMode === DataOwnershipMode.OWNER) return { ownerId: actor.id };
    return { assignedTo: actor.id };
  }

  async find(
    actor: AuthenticatedUser,
    role: string | undefined,
    applicationId: string,
    modelId: string,
    ownershipMode: DataOwnershipMode,
    recordId: string,
    recordScopes: ApplicationRecordScope[] = [],
  ) {
    const record = await this.prisma.applicationRecord.findFirst({
      where: {
        id: recordId,
        applicationId,
        modelId,
        deletedAt: null,
        ...this.scope(actor, role, ownershipMode, recordScopes),
      },
    });
    if (!record)
      throw new NotFoundException({
        code: 'RECORD_NOT_FOUND',
        message: 'Record was not found.',
      });
    return record;
  }
}
