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
    const where: Prisma.AuditLogWhereInput = {
      ...(query.userId ? { userId: query.userId } : {}),
      ...(query.workspaceId ? { workspaceId: query.workspaceId } : {}),
      ...(query.action
        ? { action: { contains: query.action, mode: 'insensitive' } }
        : {}),
      ...(query.status ? { status: query.status } : {}),
    };
    const events = await this.prisma.auditLog.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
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
      },
    });

    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'auth.audit.success',
      data: { events, limit: query.limit },
    });
  }
}
