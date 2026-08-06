import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApplicationCapabilityStatus,
  ApplicationStatus,
  DomainMappingStatus,
} from '@prisma/client';
import { resolveLanguage } from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';

type WorkspaceRankingRow = {
  id: string;
  name: string;
  value: bigint;
};

@Injectable()
export class PlatformDashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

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
      workspaceActivity,
      workspaceUpdates,
      workspaceRecords,
      workspaceStorage,
      workspaceApplications,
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
      this.prisma.$queryRaw<WorkspaceRankingRow[]>`
        SELECT w.id, w.name, COUNT(a.id)::bigint AS value
        FROM "Workspace" w
        JOIN "AuditLog" a ON a."workspaceId" = w.id
        WHERE w."deletedAt" IS NULL
        GROUP BY w.id, w.name
        ORDER BY value DESC, w.name ASC
        LIMIT 6
      `,
      this.prisma.$queryRaw<WorkspaceRankingRow[]>`
        SELECT w.id, w.name, COUNT(a.id)::bigint AS value
        FROM "Workspace" w
        JOIN "AuditLog" a ON a."workspaceId" = w.id
        WHERE w."deletedAt" IS NULL
          AND (
            a.action LIKE '%UPDATED%'
            OR a.action LIKE '%CREATED%'
            OR a.action LIKE '%PUBLISHED%'
          )
        GROUP BY w.id, w.name
        ORDER BY value DESC, w.name ASC
        LIMIT 6
      `,
      this.prisma.$queryRaw<WorkspaceRankingRow[]>`
        SELECT w.id, w.name, COUNT(r.id)::bigint AS value
        FROM "Workspace" w
        JOIN "Application" app ON app."workspaceId" = w.id
        JOIN "ApplicationRecord" r ON r."applicationId" = app.id
        WHERE w."deletedAt" IS NULL
          AND app."deletedAt" IS NULL
          AND r."deletedAt" IS NULL
        GROUP BY w.id, w.name
        ORDER BY value DESC, w.name ASC
        LIMIT 6
      `,
      this.prisma.$queryRaw<WorkspaceRankingRow[]>`
        SELECT w.id, w.name, COALESCE(SUM(f."sizeBytes"), 0)::bigint AS value
        FROM "Workspace" w
        JOIN "FileAsset" f ON f."workspaceId" = w.id
        WHERE w."deletedAt" IS NULL
          AND f."deletedAt" IS NULL
        GROUP BY w.id, w.name
        ORDER BY value DESC, w.name ASC
        LIMIT 6
      `,
      this.prisma.$queryRaw<WorkspaceRankingRow[]>`
        SELECT w.id, w.name, COUNT(app.id)::bigint AS value
        FROM "Workspace" w
        JOIN "Application" app ON app."workspaceId" = w.id
        WHERE w."deletedAt" IS NULL
          AND app."deletedAt" IS NULL
        GROUP BY w.id, w.name
        ORDER BY value DESC, w.name ASC
        LIMIT 6
      `,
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
        rankings: {
          activity: this.ranking(workspaceActivity),
          updates: this.ranking(workspaceUpdates),
          records: this.ranking(workspaceRecords),
          storage: this.ranking(workspaceStorage),
          applications: this.ranking(workspaceApplications),
        },
        recentActivity,
      },
    };
  }

  async sites(lang: string, actor: AuthenticatedUser) {
    const applications = await this.prisma.application.findMany({
      where: {
        deletedAt: null,
        status: ApplicationStatus.ACTIVE,
        publishedVersion: { gt: 0 },
        domains: {
          some: { status: DomainMappingStatus.ACTIVE, deletedAt: null },
        },
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      select: {
        id: true,
        name: true,
        slug: true,
        visibility: true,
        defaultLanguage: true,
        publishedVersion: true,
        updatedAt: true,
        workspace: {
          select: {
            id: true,
            name: true,
            memberships: {
              where: { userId: actor.id, isActive: true },
              select: { role: true },
              take: 1,
            },
          },
        },
        domains: {
          where: { status: DomainMappingStatus.ACTIVE, deletedAt: null },
          orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
          select: {
            hostname: true,
            type: true,
            isPrimary: true,
            tlsStatus: true,
          },
        },
      },
    });
    return {
      success: true,
      language: resolveLanguage(lang),
      domain: 'platform-sites',
      data: {
        sites: applications.map((application) => ({
          id: application.id,
          name: application.name,
          slug: application.slug,
          visibility: application.visibility,
          defaultLanguage: application.defaultLanguage,
          publishedVersion: application.publishedVersion,
          updatedAt: application.updatedAt,
          workspace: {
            id: application.workspace.id,
            name: application.workspace.name,
          },
          domains: application.domains,
          url: this.siteUrl(application.domains[0]?.hostname),
          canOpenStudio:
            actor.isRoot || application.workspace.memberships.length > 0,
        })),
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

  private ranking(rows: WorkspaceRankingRow[]) {
    return rows.map((row) => ({
      workspaceId: row.id,
      name: row.name,
      value: Number(row.value),
    }));
  }

  private siteUrl(hostname: string | undefined) {
    if (!hostname) return null;
    const url = new URL(
      this.config.get<string>('APP_FRONTEND_URL', 'http://localhost:3001'),
    );
    url.hostname = hostname;
    if (!['localhost', '127.0.0.1'].includes(hostname)) url.port = '';
    url.pathname = '/';
    url.search = '';
    url.hash = '';
    return url.toString().replace(/\/$/, '');
  }
}
