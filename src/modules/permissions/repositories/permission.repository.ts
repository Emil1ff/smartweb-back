import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { ListPermissionsDto } from '@/modules/permissions/dto/permission.dto';

export const permissionDetailInclude = {
  module: true,
  _count: { select: { roles: true } },
} satisfies Prisma.PermissionInclude;

export type PermissionDetailRecord = Prisma.PermissionGetPayload<{
  include: typeof permissionDetailInclude;
}>;

@Injectable()
export class PermissionRepository {
  constructor(private readonly prisma: PrismaService) {}

  findPage(query: ListPermissionsDto): Promise<PermissionDetailRecord[]> {
    return this.prisma.permission.findMany({
      where: {
        ...(query.includeInactive
          ? {}
          : { isActive: true, module: { isActive: true } }),
        ...(query.moduleId ? { moduleId: query.moduleId } : {}),
        ...(query.search
          ? {
              OR: [
                { code: { contains: query.search, mode: 'insensitive' } },
                { name: { contains: query.search, mode: 'insensitive' } },
              ] as Prisma.PermissionWhereInput[],
            }
          : {}),
      },
      include: permissionDetailInclude,
      orderBy: { id: 'asc' },
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
  }

  findById(id: string): Promise<PermissionDetailRecord | null> {
    return this.prisma.permission.findUnique({
      where: { id },
      include: permissionDetailInclude,
    });
  }
}
