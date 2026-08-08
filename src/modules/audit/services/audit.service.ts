import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';
import { ListAuditLogsDto } from '@/modules/audit/dto/list-audit-logs.dto';

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async list(lang: string, query: ListAuditLogsDto) {
    const createdAt = this.createdAtRange(query.from, query.to);
    const sortDir = query.sortDir ?? 'desc';
    const where: Prisma.AuditLogWhereInput = {
      ...(query.userId ? { userId: query.userId } : {}),
      ...(query.workspaceId ? { workspaceId: query.workspaceId } : {}),
      ...(query.action
        ? { action: { contains: query.action, mode: 'insensitive' } }
        : {}),
      ...(query.resource
        ? { resource: { contains: query.resource, mode: 'insensitive' } }
        : {}),
      ...(query.resourceId ? { resourceId: query.resourceId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(createdAt ? { createdAt } : {}),
      ...(query.search
        ? {
            OR: [
              { action: { contains: query.search, mode: 'insensitive' } },
              { resource: { contains: query.search, mode: 'insensitive' } },
              {
                description: {
                  contains: query.search,
                  mode: 'insensitive',
                },
              },
              {
                user: {
                  is: {
                    OR: [
                      {
                        username: {
                          contains: query.search,
                          mode: 'insensitive',
                        },
                      },
                      {
                        email: {
                          contains: query.search,
                          mode: 'insensitive',
                        },
                      },
                    ],
                  },
                },
              },
            ],
          }
        : {}),
    };
    const [total, events] = await this.prisma.$transaction([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        orderBy: [{ [query.sortBy]: sortDir }, { id: sortDir }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          userId: true,
          workspaceId: true,
          action: true,
          resource: true,
          resourceId: true,
          ipAddress: true,
          browser: true,
          os: true,
          device: true,
          status: true,
          description: true,
          createdAt: true,
          user: { select: { id: true, username: true, email: true } },
          workspace: { select: { id: true, name: true, slug: true } },
          application: { select: { id: true, name: true, slug: true } },
        },
      }),
    ]);
    const pages = Math.max(1, Math.ceil(total / query.limit));

    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'auth.audit.success',
      data: {
        events,
        pagination: {
          page: query.page,
          pageSize: query.limit,
          pages,
          total,
          hasPrevious: query.page > 1,
          hasNext: query.page < pages,
        },
      },
    });
  }

  private createdAtRange(
    from?: string,
    to?: string,
  ): Prisma.DateTimeFilter | undefined {
    if (!from && !to) return undefined;
    const range: Prisma.DateTimeFilter = {};
    if (from) range.gte = this.parseBound(from, 'start');
    if (to) range.lte = this.parseBound(to, 'end');
    return range;
  }

  private parseBound(value: string, edge: 'start' | 'end') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return new Date(
        `${value}T${edge === 'start' ? '00:00:00.000' : '23:59:59.999'}Z`,
      );
    }
    return new Date(value);
  }
}
