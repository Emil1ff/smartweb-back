import { Injectable, NotFoundException } from '@nestjs/common';
import { ApplicationStatus } from '@prisma/client';
import { resolveLanguage } from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';

@Injectable()
export class PublicSitesService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(lang: string, rawSlug: string) {
    const slug = rawSlug.trim().toLowerCase();
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 80)
      this.missing();

    return this.resolveWhere(lang, { slug });
  }

  async resolveApplication(lang: string, applicationId: string) {
    return this.resolveWhere(lang, { id: applicationId });
  }

  private async resolveWhere(
    lang: string,
    identity: { id?: string; slug?: string },
  ) {
    const application = await this.prisma.application.findFirst({
      where: {
        ...identity,
        deletedAt: null,
        status: ApplicationStatus.ACTIVE,
        publishedVersion: { gt: 0 },
      },
      select: {
        id: true,
        name: true,
        slug: true,
        visibility: true,
        defaultLanguage: true,
        publishedVersion: true,
      },
    });
    if (!application) this.missing();

    return {
      success: true,
      language: resolveLanguage(lang),
      domain: 'public-sites',
      data: {
        applicationId: application.id,
        name: application.name,
        slug: application.slug,
        visibility: application.visibility,
        defaultLanguage: application.defaultLanguage,
        publishedVersion: application.publishedVersion,
        canonicalPath: `/sites/${application.slug}`,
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
