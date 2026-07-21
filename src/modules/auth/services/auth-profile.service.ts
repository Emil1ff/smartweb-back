import { Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';

@Injectable()
export class AuthProfileService {
  constructor(private readonly prisma: PrismaService) {}

  async me(lang: string, actor: AuthenticatedUser) {
    const language = resolveLanguage(lang);
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: actor.id },
      include: {
        profile: true,
        settings: { include: { language: true } },
        roles: { include: { role: true } },
        twoFactorSecret: { select: { enabled: true, enabledAt: true } },
        oauthProviders: {
          select: { provider: true, email: true, createdAt: true },
        },
      },
    });
    return buildLocalizedResponse(language, {
      success: true,
      messageKey: 'auth.me.success',
      data: {
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          phoneNumber: user.phoneNumber,
          emailVerified: user.emailVerified,
          phoneVerified: user.phoneVerified,
          isActive: user.isActive,
          profile: user.profile,
          roles: user.roles.map(({ role }) => ({
            name: role.name,
            code: role.normalizedName,
            isRoot: role.isRoot,
          })),
          permissions: actor.permissions,
          settings: user.settings,
          security: {
            twoFactorEnabled: user.twoFactorSecret?.enabled ?? false,
            twoFactorEnabledAt: user.twoFactorSecret?.enabledAt ?? null,
            providers: user.oauthProviders,
          },
          createdAt: user.createdAt,
          updatedAt: user.updatedAt,
        },
      },
    });
  }

  async audit(lang: string, actor: AuthenticatedUser, limit = 50) {
    const language = resolveLanguage(lang);
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const events = await this.prisma.auditLog.findMany({
      where: { userId: actor.id },
      orderBy: { createdAt: 'desc' },
      take: safeLimit,
      select: {
        id: true,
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
      },
    });
    return buildLocalizedResponse(language, {
      success: true,
      messageKey: 'auth.audit.success',
      data: { events, limit: safeLimit },
    });
  }
}
