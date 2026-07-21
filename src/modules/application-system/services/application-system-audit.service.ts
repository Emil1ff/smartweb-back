import { Injectable } from '@nestjs/common';
import { ApplicationAccessMode, Prisma } from '@prisma/client';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationRuntimePolicyService } from '@/modules/application-access/policies/application-runtime-policy.service';
import { APPLICATION_SYSTEM_PERMISSIONS } from '@/modules/application-system/constants/application-system.constants';
import type { ListApplicationSystemItemsDto } from '@/modules/application-system/dto/application-system.dto';

@Injectable()
export class ApplicationSystemAuditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly runtime: ApplicationRuntimePolicyService,
  ) {}

  async list(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    query: ListApplicationSystemItemsDto,
  ) {
    const scope = await this.runtime.resolve(actor, applicationId);
    const canViewAll =
      scope.isOwner ||
      (scope.application.accessMode === ApplicationAccessMode.RBAC &&
        scope.permissionCodes.includes(
          APPLICATION_SYSTEM_PERMISSIONS.AUDIT_VIEW.code,
        ));
    const where: Prisma.AuditLogWhereInput = {
      applicationId,
      ...(!canViewAll ? { userId: actor.id } : {}),
      ...(query.action
        ? { action: { contains: query.action, mode: 'insensitive' } }
        : {}),
    };
    const events = await this.prisma.auditLog.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
      select: {
        id: true,
        userId: true,
        applicationId: true,
        action: true,
        resource: true,
        resourceId: true,
        oldValue: true,
        newValue: true,
        status: true,
        description: true,
        createdAt: true,
        user: {
          select: {
            id: true,
            username: true,
            profile: {
              select: { firstName: true, lastName: true, avatar: true },
            },
          },
        },
      },
    });
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'applicationSystem.audit.retrieved',
      data: {
        events,
        visibility: canViewAll ? 'ALL' : 'OWN',
        appendOnly: true,
      },
      domain: 'application-system',
    });
  }
}
