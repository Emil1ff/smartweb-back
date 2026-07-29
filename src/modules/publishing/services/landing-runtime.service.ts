import { Injectable, NotFoundException } from '@nestjs/common';
import {
  ApplicationMembershipStatus,
  ApplicationStatus,
  ApplicationVisibility,
} from '@prisma/client';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { LandingRuntimePresenter } from '@/modules/publishing/services/landing-runtime.presenter';
import type { PublishingSnapshot } from '@/modules/publishing/services/publishing-compiler.service';

@Injectable()
export class LandingRuntimeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly presenter: LandingRuntimePresenter,
  ) {}

  async bootstrap(
    lang: string,
    actor: AuthenticatedUser | undefined,
    applicationId: string,
  ) {
    const { snapshot, version, visibility } = await this.resolve(
      actor,
      applicationId,
    );
    return this.response(
      lang,
      'landing.runtime.bootstrap.retrieved',
      this.presenter.bootstrap(snapshot, {
        requireEnabled: true,
        publishedVersion: version,
        visibility,
      }),
    );
  }

  async page(
    lang: string,
    actor: AuthenticatedUser | undefined,
    applicationId: string,
    pageSlug: string,
  ) {
    const { snapshot, version, visibility } = await this.resolve(
      actor,
      applicationId,
    );
    return this.response(
      lang,
      'landing.runtime.page.retrieved',
      this.presenter.page(snapshot, pageSlug, {
        requireEnabled: true,
        publishedVersion: version,
        visibility,
      }),
    );
  }

  private async resolve(
    actor: AuthenticatedUser | undefined,
    applicationId: string,
  ) {
    const application = await this.prisma.application.findFirst({
      where: { id: applicationId, deletedAt: null },
      select: {
        status: true,
        publishedVersion: true,
        memberships: {
          where: {
            userId: actor?.id ?? '00000000-0000-0000-0000-000000000000',
            status: ApplicationMembershipStatus.ACTIVE,
            deletedAt: null,
          },
          select: { id: true },
          take: 1,
        },
      },
    });
    if (
      !application ||
      application.status !== ApplicationStatus.ACTIVE ||
      application.publishedVersion < 1
    )
      this.missing();
    const version = await this.prisma.publishedVersion.findUnique({
      where: {
        applicationId_version: {
          applicationId,
          version: application.publishedVersion,
        },
      },
      select: { snapshot: true, version: true },
    });
    if (!version) this.missing();
    const snapshot = version.snapshot as unknown as PublishingSnapshot;
    const landing = snapshot.landingSite;
    if (!landing?.enabled) this.missing();
    const visibility = Object.values(ApplicationVisibility).includes(
      landing.visibility,
    )
      ? landing.visibility
      : ApplicationVisibility.PRIVATE;
    if (
      visibility === ApplicationVisibility.PRIVATE &&
      actor?.isRoot !== true &&
      !application.memberships.length
    )
      this.missing();
    return {
      snapshot,
      version: version.version,
      visibility,
    };
  }

  private response(
    lang: string,
    messageKey: Parameters<typeof buildLocalizedResponse>[1]['messageKey'],
    data: Record<string, unknown>,
  ) {
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey,
      data,
      domain: 'landing-runtime',
    });
  }

  private missing(): never {
    throw new NotFoundException({
      code: 'LANDING_RUNTIME_NOT_FOUND',
      message: 'Landing runtime content was not found.',
    });
  }
}
