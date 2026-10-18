import { Injectable, NotFoundException } from '@nestjs/common';
import {
  ApplicationStatus,
  ApplicationVisibility,
  Prisma,
} from '@prisma/client';
import { resolveLanguage } from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';
import { publishedApplicationUiSnapshot } from '@/modules/publishing/services/published-release';

@Injectable()
export class PublicSitesService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(lang: string, rawSlug: string) {
    const slug = rawSlug.trim().toLowerCase();
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 80)
      this.missing();

    const releases = await this.prisma.$queryRaw<
      Array<{
        applicationId: string;
        visibility: ApplicationVisibility;
        publishedVersion: number;
        uiSnapshot: Prisma.JsonValue;
      }>
    >`
      SELECT application."id" AS "applicationId",
             application."visibility",
             application."publishedVersion",
             release."uiSnapshot"
      FROM "PublishedVersion" release
      INNER JOIN "Application" application
        ON application."id" = release."applicationId"
       AND application."publishedVersion" = release."version"
      INNER JOIN "Workspace" workspace
        ON workspace."id" = application."workspaceId"
      WHERE release."uiSnapshot" #>> '{content,slug}' = ${slug}
        AND application."status" = 'ACTIVE'::"ApplicationStatus"
        AND application."publishedVersion" > 0
        AND application."deletedAt" IS NULL
        AND workspace."deletedAt" IS NULL
      LIMIT 2
    `;
    // Published slugs are expected to be globally unique. Fail closed if
    // legacy/manual mutations ever create an ambiguous active release route.
    if (releases.length !== 1) this.missing();
    return this.releasedResponse(lang, releases[0]);
  }

  async resolveApplication(lang: string, applicationId: string) {
    const application = await this.prisma.application.findFirst({
      where: {
        id: applicationId,
        deletedAt: null,
        status: ApplicationStatus.ACTIVE,
        publishedVersion: { gt: 0 },
        workspace: { deletedAt: null },
      },
      select: {
        id: true,
        visibility: true,
        publishedVersion: true,
      },
    });
    if (!application) this.missing();
    const release = await this.prisma.publishedVersion.findUnique({
      where: {
        applicationId_version: {
          applicationId: application.id,
          version: application.publishedVersion,
        },
      },
      select: { uiSnapshot: true },
    });
    return this.releasedResponse(lang, {
      applicationId: application.id,
      visibility: application.visibility,
      publishedVersion: application.publishedVersion,
      uiSnapshot: release?.uiSnapshot,
    });
  }

  private releasedResponse(
    lang: string,
    release: {
      applicationId: string;
      visibility: ApplicationVisibility;
      publishedVersion: number;
      uiSnapshot: Prisma.JsonValue | null | undefined;
    },
  ) {
    const snapshot = publishedApplicationUiSnapshot(
      release.uiSnapshot,
      release.applicationId,
    )?.content;
    if (!snapshot) this.missing();

    return {
      success: true,
      language: resolveLanguage(lang),
      domain: 'public-sites',
      data: {
        applicationId: release.applicationId,
        name: snapshot.name,
        slug: snapshot.slug,
        visibility: release.visibility,
        defaultLanguage: snapshot.defaultLanguage,
        publishedVersion: release.publishedVersion,
        canonicalPath: `/sites/${snapshot.slug}`,
      },
    };
  }

  private missing(): never {
    throw new NotFoundException({
      code: 'PUBLIC_SITE_NOT_FOUND',
      message: 'Published site was not found.',
    });
  }
}
