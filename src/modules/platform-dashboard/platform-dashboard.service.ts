import { Injectable } from '@nestjs/common';
import { ApplicationCapabilityStatus, ApplicationStatus } from '@prisma/client';
import { resolveLanguage } from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';

@Injectable()
export class PlatformDashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async get(lang: string) {
    const now = new Date();
    const since = new Date(now);
    since.setUTCHours(0, 0, 0, 0);
    since.setUTCDate(since.getUTCDate() - 6);

    const [
      users,
      activeUsers,
      verifiedUsers,
      lockedUsers,
      workspaces,
      applications,
      liveApplications,
      panels,
      pages,
      models,
      records,
      activeCapabilities,
      activeSessions,
      pendingOutbox,
      deadLetters,
      recentActivity,
      recentUsers,
      recentWorkspaces,
      recentApplications,
    ] = await Promise.all([
      this.prisma.user.count({ where: { deletedAt: null } }),
      this.prisma.user.count({ where: { deletedAt: null, isActive: true } }),
      this.prisma.user.count({
        where: { deletedAt: null, emailVerified: true },
      }),
      this.prisma.user.count({ where: { deletedAt: null, isLocked: true } }),
      this.prisma.workspace.count({ where: { deletedAt: null } }),
      this.prisma.application.count({ where: { deletedAt: null } }),
      this.prisma.application.count({
        where: {
          deletedAt: null,
          status: ApplicationStatus.ACTIVE,
          publishedVersion: { gt: 0 },
        },
      }),
      this.prisma.applicationPanel.count({ where: { isActive: true } }),
      this.prisma.builderPage.count({ where: { deletedAt: null } }),
      this.prisma.dataModel.count({ where: { deletedAt: null } }),
      this.prisma.applicationRecord.count({ where: { deletedAt: null } }),
      this.prisma.applicationCapability.count({
        where: { status: ApplicationCapabilityStatus.ACTIVE },
      }),
      this.prisma.session.count({
        where: { isRevoked: false, expiresAt: { gt: now } },
      }),
      this.prisma.outboxEvent.count({
        where: { publishedAt: null, deadLetteredAt: null },
      }),
      this.prisma.outboxEvent.count({
        where: { deadLetteredAt: { not: null } },
      }),
      this.prisma.auditLog.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 10,
        select: {
          id: true,
          action: true,
          resource: true,
          resourceId: true,
          status: true,
          createdAt: true,
          user: { select: { id: true, username: true, email: true } },
          workspace: { select: { id: true, name: true, slug: true } },
          application: { select: { id: true, name: true, slug: true } },
        },
      }),
      this.prisma.user.findMany({
        where: { createdAt: { gte: since }, deletedAt: null },
        select: { createdAt: true },
      }),
      this.prisma.workspace.findMany({
        where: { createdAt: { gte: since }, deletedAt: null },
        select: { createdAt: true },
      }),
      this.prisma.application.findMany({
        where: { createdAt: { gte: since }, deletedAt: null },
        select: { createdAt: true },
      }),
    ]);

    return {
      success: true,
      language: resolveLanguage(lang),
      domain: 'platform-dashboard',
      data: {
        generatedAt: now,
        totals: {
          users,
          activeUsers,
          verifiedUsers,
          lockedUsers,
          workspaces,
          applications,
          liveApplications,
          draftApplications: applications - liveApplications,
          panels,
          pages,
          models,
          records,
          activeCapabilities,
          activeSessions,
        },
        health: {
          database: 'UP',
          outbox: deadLetters > 0 ? 'DEGRADED' : 'UP',
          pendingOutbox,
          deadLetters,
        },
        growth: this.growth(since, {
          users: recentUsers.map(({ createdAt }) => createdAt),
          workspaces: recentWorkspaces.map(({ createdAt }) => createdAt),
          applications: recentApplications.map(({ createdAt }) => createdAt),
        }),
        recentActivity,
      },
    };
  }

  private growth(
    since: Date,
    values: Record<'users' | 'workspaces' | 'applications', Date[]>,
  ) {
    return Array.from({ length: 7 }, (_, index) => {
      const date = new Date(since);
      date.setUTCDate(since.getUTCDate() + index);
      const key = date.toISOString().slice(0, 10);
      const count = (dates: Date[]) =>
        dates.filter((value) => value.toISOString().slice(0, 10) === key)
          .length;
      return {
        date: key,
        users: count(values.users),
        workspaces: count(values.workspaces),
        applications: count(values.applications),
      };
    });
  }
}
