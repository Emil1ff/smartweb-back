import { Injectable, NotFoundException } from '@nestjs/common';
import { DataOwnershipMode, Prisma, WorkspaceMemberRole } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';

@Injectable()
export class RecordAccessService {
  constructor(private readonly prisma: PrismaService) {}

  isManager(actor: AuthenticatedUser, role: string | undefined) {
    return (
      actor.isRoot ||
      role === 'APPLICATION_OWNER' ||
      role === WorkspaceMemberRole.OWNER ||
      role === WorkspaceMemberRole.ADMIN
    );
  }

  scope(
    actor: AuthenticatedUser,
    role: string | undefined,
    ownershipMode: DataOwnershipMode,
  ): Prisma.ApplicationRecordWhereInput {
    if (
      this.isManager(actor, role) ||
      ownershipMode === DataOwnershipMode.SHARED
    )
      return {};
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
  ) {
    const record = await this.prisma.applicationRecord.findFirst({
      where: {
        id: recordId,
        applicationId,
        modelId,
        deletedAt: null,
        ...this.scope(actor, role, ownershipMode),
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
