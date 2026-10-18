import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApplicationMembershipStatus,
  ApplicationStatus,
  ApplicationVisibility,
  LandingMetricType,
  Prisma,
} from '@prisma/client';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { LandingRuntimePresenter } from '@/modules/publishing/services/landing-runtime.presenter';
import { hydratePublishedRelease } from '@/modules/publishing/services/published-release';
import type { CreateLandingSubmissionDto } from '@/modules/publishing/dto/landing-submission.dto';
import {
  PublicLandingEventType,
  type TrackLandingEventDto,
} from '@/modules/publishing/dto/landing-analytics.dto';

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

  async submit(
    lang: string,
    actor: AuthenticatedUser | undefined,
    applicationId: string,
    pageSlug: string,
    dto: CreateLandingSubmissionDto,
  ) {
    const { snapshot } = await this.resolve(actor, applicationId);
    if (dto.website?.trim())
      return this.response(lang, 'landing.runtime.submission.created', {
        accepted: true,
      });
    const landing = snapshot.landingSite;
    const page = snapshot.pages.find(
      (item) =>
        item.panelId === landing?.panelId &&
        item.slug === pageSlug &&
        item.deletedAt === null,
    );
    const component = page?.components.find(
      (item) =>
        item.key === dto.componentKey &&
        item.type === 'CONTACT_FORM' &&
        item.deletedAt === null,
    );
    if (!landing || !page || !component) this.invalidSubmission();
    const values = this.submissionValues(component.config, dto.values);
    const created = await this.prisma.$transaction(async (tx) => {
      const submission = await tx.landingSubmission.create({
        data: {
          applicationId,
          landingSiteId: landing.id,
          pageKey: page.key,
          componentKey: component.key,
          values,
        },
        select: { id: true, status: true, version: true, createdAt: true },
      });
      await this.incrementMetric(tx, {
        applicationId,
        landingSiteId: landing.id,
        pageKey: page.key,
        componentKey: component.key,
        type: LandingMetricType.FORM_SUBMISSION,
      });
      return submission;
    });
    return this.response(lang, 'landing.runtime.submission.created', {
      accepted: true,
      submission: created,
    });
  }

  async track(
    lang: string,
    actor: AuthenticatedUser | undefined,
    applicationId: string,
    pageSlug: string,
    dto: TrackLandingEventDto,
  ) {
    const { snapshot } = await this.resolve(actor, applicationId);
    const landing = snapshot.landingSite;
    const page = snapshot.pages.find(
      (item) =>
        item.panelId === landing?.panelId &&
        item.slug === pageSlug &&
        item.deletedAt === null,
    );
    if (!landing || !page) this.invalidEvent();

    let componentKey = '';
    let actionType = '';
    if (dto.eventType === PublicLandingEventType.CTA_CLICK) {
      componentKey = dto.componentKey?.trim() ?? '';
      actionType = dto.actionType ?? '';
      const component = page.components.find(
        (item) => item.key === componentKey && item.deletedAt === null,
      );
      if (
        !component ||
        !actionType ||
        !this.hasPublishedAction(component.config, actionType)
      )
        this.invalidEvent();
    } else if (dto.componentKey || dto.actionType) {
      this.invalidEvent();
    }

    await this.incrementMetric(this.prisma, {
      applicationId,
      landingSiteId: landing.id,
      pageKey: page.key,
      componentKey,
      actionType,
      type: LandingMetricType[dto.eventType],
    });
    return this.response(lang, 'landing.runtime.event.accepted', {
      accepted: true,
    });
  }

  private async incrementMetric(
    client: Pick<Prisma.TransactionClient, 'landingMetricDaily'>,
    input: {
      applicationId: string;
      landingSiteId: string;
      pageKey: string;
      componentKey?: string;
      actionType?: string;
      type: LandingMetricType;
    },
  ) {
    const now = new Date();
    const day = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    const componentKey = input.componentKey ?? '';
    const actionType = input.actionType ?? '';
    await client.landingMetricDaily.upsert({
      where: {
        applicationId_day_pageKey_componentKey_actionType_type: {
          applicationId: input.applicationId,
          day,
          pageKey: input.pageKey,
          componentKey,
          actionType,
          type: input.type,
        },
      },
      create: {
        ...input,
        componentKey,
        actionType,
        day,
        count: 1,
        firstOccurredAt: now,
        lastOccurredAt: now,
      },
      update: { count: { increment: 1 }, lastOccurredAt: now },
    });
  }

  private hasPublishedAction(value: unknown, actionType: string): boolean {
    if (Array.isArray(value))
      return value.some((item) => this.hasPublishedAction(item, actionType));
    if (!value || typeof value !== 'object') return false;
    const record = value as Record<string, unknown>;
    if (record.type === actionType) return true;
    return Object.values(record).some((item) =>
      this.hasPublishedAction(item, actionType),
    );
  }

  private submissionValues(rawConfig: unknown, input: Record<string, unknown>) {
    const config = this.record(rawConfig);
    const fields = Array.isArray(config.fields) ? config.fields : [];
    if (!fields.length || Object.keys(input).length > fields.length)
      this.invalidSubmission();
    const result: Record<string, string | boolean> = {};
    for (const rawField of fields) {
      const field = this.record(rawField);
      const key = typeof field.key === 'string' ? field.key : '';
      if (!key) this.invalidSubmission();
      const value = input[key];
      if (field.required === true && (value === undefined || value === ''))
        this.invalidSubmission();
      if (value === undefined) continue;
      if (field.type === 'CHECKBOX') {
        if (typeof value !== 'boolean') this.invalidSubmission();
        result[key] = value;
        continue;
      }
      if (typeof value !== 'string' || value.length > 5_000)
        this.invalidSubmission();
      const normalized = value.trim();
      if (field.required === true && !normalized) this.invalidSubmission();
      if (
        field.type === 'EMAIL' &&
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)
      )
        this.invalidSubmission();
      result[key] = normalized;
    }
    if (JSON.stringify(result).length > 20_000) this.invalidSubmission();
    return result;
  }

  private record(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private invalidSubmission(): never {
    throw new BadRequestException({
      code: 'LANDING_SUBMISSION_INVALID',
      message: 'Landing form submission is invalid.',
    });
  }

  private invalidEvent(): never {
    throw new BadRequestException({
      code: 'LANDING_EVENT_INVALID',
      message: 'Landing analytics event does not match published content.',
    });
  }

  private async resolve(
    actor: AuthenticatedUser | undefined,
    applicationId: string,
  ) {
    const application = await this.prisma.application.findFirst({
      where: {
        id: applicationId,
        deletedAt: null,
        workspace: { deletedAt: null },
      },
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
    if (!application)
      this.missing(
        'LANDING_RUNTIME_NOT_FOUND',
        'Landing runtime content was not found.',
      );
    if (
      application.status !== ApplicationStatus.ACTIVE ||
      application.publishedVersion < 1
    )
      this.missing(
        'LANDING_NOT_PUBLISHED',
        'Landing is not published for this application.',
      );
    const version = await this.prisma.publishedVersion.findUnique({
      where: {
        applicationId_version: {
          applicationId,
          version: application.publishedVersion,
        },
      },
      select: {
        uiSnapshot: true,
        schemaSnapshot: true,
        capabilityManifest: true,
        version: true,
      },
    });
    if (!version)
      this.missing(
        'LANDING_NOT_PUBLISHED',
        'Landing is not published for this application.',
      );
    const snapshot = hydratePublishedRelease(version);
    if (!snapshot)
      this.missing(
        'LANDING_NOT_PUBLISHED',
        'Landing is not published for this application.',
      );
    const landing = snapshot.landingSite;
    if (!landing?.enabled)
      this.missing(
        'LANDING_NOT_ENABLED',
        'Landing is disabled for this application.',
      );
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
      this.missing(
        'LANDING_ACCESS_REQUIRED',
        'Sign in with application access to view this landing.',
      );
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

  private missing(
    code = 'LANDING_RUNTIME_NOT_FOUND' as
      | 'LANDING_RUNTIME_NOT_FOUND'
      | 'LANDING_NOT_PUBLISHED'
      | 'LANDING_NOT_ENABLED'
      | 'LANDING_ACCESS_REQUIRED',
    message = 'Landing runtime content was not found.',
  ): never {
    throw new NotFoundException({ code, message });
  }
}
