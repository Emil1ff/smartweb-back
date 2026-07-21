import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { ListModulesDto } from '@/modules/permissions/dto/module.dto';

export const moduleCatalogInclude = {
  permissions: {
    orderBy: [{ group: 'asc' }, { code: 'asc' }],
    include: { _count: { select: { roles: true } } },
  },
} satisfies Prisma.ModuleInclude;

export type ModuleCatalogRecord = Prisma.ModuleGetPayload<{
  include: typeof moduleCatalogInclude;
}>;

@Injectable()
export class ModuleRepository {
  constructor(private readonly prisma: PrismaService) {}

  findCatalog(query: ListModulesDto): Promise<ModuleCatalogRecord[]> {
    return this.prisma.module.findMany({
      where: {
        ...(query.includeInactive ? {} : { isActive: true }),
        ...(query.search
          ? {
              OR: [
                { code: { contains: query.search, mode: 'insensitive' } },
                { name: { contains: query.search, mode: 'insensitive' } },
              ] as Prisma.ModuleWhereInput[],
            }
          : {}),
      },
      include: {
        permissions: {
          where: query.includeInactive ? {} : { isActive: true },
          orderBy: [{ group: 'asc' }, { code: 'asc' }],
          include: { _count: { select: { roles: true } } },
        },
      },
      orderBy: [{ order: 'asc' }, { code: 'asc' }],
    });
  }

  findById(id: string) {
    return this.prisma.module.findUnique({ where: { id } });
  }

  findCatalogById(id: string): Promise<ModuleCatalogRecord | null> {
    return this.prisma.module.findUnique({
      where: { id },
      include: moduleCatalogInclude,
    });
  }
}
