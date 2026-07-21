import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AuthzCacheService } from '@/modules/permissions/services/authz-cache.service';

@Injectable()
export class PermissionCatalogSupportService {
  constructor(private readonly cache: AuthzCacheService) {}

  outbox(
    tx: Prisma.TransactionClient,
    eventType: string,
    aggregateType: string,
    aggregateId: string,
    payload: Prisma.InputJsonValue,
  ) {
    return tx.outboxEvent.create({
      data: { eventType, aggregateType, aggregateId, payload },
    });
  }

  async invalidatePermissionUsers(
    tx: Prisma.TransactionClient,
    permissionIds: string[],
  ): Promise<string[]> {
    if (!permissionIds.length) return [];
    const assignments = await tx.userRole.findMany({
      where: {
        role: {
          permissions: { some: { permissionId: { in: permissionIds } } },
        },
      },
      select: { userId: true },
      distinct: ['userId'],
    });
    return assignments.map(({ userId }) => userId);
  }

  async invalidate(userIds: string[]): Promise<void> {
    await this.cache.invalidateMany(userIds);
  }
}
