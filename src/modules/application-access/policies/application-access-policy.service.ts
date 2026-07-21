import { Injectable, NotFoundException } from '@nestjs/common';
import {
  ApplicationMemberRole,
  ApplicationMembershipStatus,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import { RequestContextService } from '@/common/interfaces/request-context.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';

@Injectable()
export class ApplicationAccessPolicyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly context: RequestContextService,
  ) {}

  async requireOwner(actor: AuthenticatedUser, applicationId: string) {
    const application = await this.prisma.application.findFirst({
      where: {
        id: applicationId,
        deletedAt: null,
        ...(actor.isRoot
          ? {}
          : {
              memberships: {
                some: {
                  userId: actor.id,
                  role: ApplicationMemberRole.OWNER,
                  status: ApplicationMembershipStatus.ACTIVE,
                  deletedAt: null,
                },
              },
            }),
      },
      select: {
        id: true,
        workspaceId: true,
        name: true,
        slug: true,
        accessMode: true,
        registrationMode: true,
      },
    });
    if (!application)
      throw new NotFoundException({
        code: 'APPLICATION_ACCESS_NOT_FOUND',
        message: 'Application access scope was not found.',
      });
    this.context.setScope({
      workspaceId: application.workspaceId,
      applicationId: application.id,
    });
    return application;
  }
}
