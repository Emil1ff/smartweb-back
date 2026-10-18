import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApplicationPanelSurfaceType,
  ApplicationType,
  BuilderComponentType,
  BuilderPageStatus,
  BuilderPageType,
  FileAssetStatus,
  LandingStructureMode,
  PanelLayoutType,
  Prisma,
  WorkspaceMemberRole,
} from '@prisma/client';
import {
  buildLocalizedResponse,
  resolveLanguage,
  type TranslationKey,
} from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationPolicyService } from '@/modules/applications/policies/application-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import {
  CreateLandingDto,
  ApplyLandingTemplateDto,
  CreateLandingPageDto,
  LandingAnalyticsQueryDto,
  ListLandingSubmissionsDto,
  UpdateLandingDto,
  UpdateLandingPageDto,
  UpdateLandingSubmissionDto,
} from '@/modules/landing/dto/landing.dto';
import { LANDING_INTERNAL_IDENTIFIERS } from '@/modules/builder/constants/reserved-identifiers.constants';
import { WorkspaceEntitlementService } from '@/modules/billing/services/workspace-entitlement.service';

const SUPPORTED_TEMPLATES = new Set(['blank', 'saas', 'texnoland']);
const RESERVED_HOSTED_PAGE_SLUGS = new Set([
  'auth',
  'portal',
  'privacy-policy',
]);

@Injectable()
export class LandingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: ApplicationPolicyService,
    private readonly mutation: ApplicationMutationService,
    private readonly entitlements: WorkspaceEntitlementService,
  ) {}

  async get(lang: string, actor: AuthenticatedUser, applicationId: string) {
    await this.policy.require(actor, applicationId);
    const landing = await this.read(applicationId);
    return this.response(lang, 'landing.retrieved', {
      landing: landing ? this.present(landing) : null,
    });
  }

  async templates(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
  ) {
    await this.policy.require(actor, applicationId);
    return this.response(lang, 'landing.templates.retrieved', {
      templates: [
        {
          key: 'blank',
          name: 'Blank canvas',
          description: 'Start with an empty home page.',
          componentTypes: [],
        },
        {
          key: 'saas',
          name: 'SaaS launch',
          description:
            'A complete launch page with hero, proof, FAQ and contact sections.',
          componentTypes: [
            BuilderComponentType.NAVBAR,
            BuilderComponentType.HERO,
            BuilderComponentType.FEATURES,
            BuilderComponentType.TESTIMONIALS,
            BuilderComponentType.CTA,
            BuilderComponentType.FAQ,
            BuilderComponentType.CONTACT_FORM,
            BuilderComponentType.FOOTER,
          ],
        },
        {
          key: 'texnoland',
          name: 'TexnoLand business',
          description:
            'TexnoLand layihəsindən uyğunlaşdırılmış tam biznes saytı: hero, haqqımızda, göstəricilər, xidmətlər, portfolio, rəylər, komanda, tərəfdaşlar və əlaqə.',
          category: 'BUSINESS',
          source: 'BUILT_IN',
          componentTypes: [
            BuilderComponentType.NAVBAR,
            BuilderComponentType.HERO,
            BuilderComponentType.TEXT,
            BuilderComponentType.IMAGE,
            BuilderComponentType.FEATURES,
            BuilderComponentType.TESTIMONIALS,
            BuilderComponentType.CONTACT_FORM,
            BuilderComponentType.CTA,
            BuilderComponentType.FOOTER,
          ],
          sectionCount: 13,
        },
      ],
    });
  }

  async create(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: CreateLandingDto,
  ) {
    const { application } = await this.write(actor, applicationId);
    this.canonical(application);
    this.template(dto.templateKey);
    if (!actor.isRoot)
      await this.assertLandingEntitlement(application.workspaceId);
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.lockApplication(tx, applicationId);
        const existing = await tx.landingSite.findUnique({
          where: { applicationId },
          select: { id: true },
        });
        if (existing) this.alreadyExists();
        await this.validateSeoImage(tx, applicationId, dto.seo);
        const orderState = await tx.applicationPanel.aggregate({
          where: { applicationId },
          _max: { order: true },
        });
        const homePageKey = await this.availablePageKey(
          tx,
          applicationId,
          LANDING_INTERNAL_IDENTIFIERS.homePageKey,
        );
        const panel = await tx.applicationPanel.create({
          data: {
            applicationId,
            key: LANDING_INTERNAL_IDENTIFIERS.panelKey,
            name: 'Landing site',
            slug: LANDING_INTERNAL_IDENTIFIERS.panelSlug,
            surfaceType: ApplicationPanelSurfaceType.LANDING,
            layoutType: PanelLayoutType.TOPBAR,
            order: (orderState._max.order ?? -1) + 1,
            isDefault: false,
            isActive: true,
            isSystem: true,
          },
        });
        const page = await tx.builderPage.create({
          data: {
            applicationId,
            panelId: panel.id,
            key: homePageKey,
            name: 'Home',
            slug: 'home',
            type: BuilderPageType.CUSTOM,
            status: dto.enabled
              ? BuilderPageStatus.ACTIVE
              : BuilderPageStatus.DRAFT,
            layout: { version: 1, grid: { columns: 12 } },
            presentation: {
              title: dto.seo?.title ?? dto.title.trim(),
              description: dto.seo?.description ?? dto.description,
              noIndex: dto.seo?.noIndex ?? false,
            },
            order: 0,
            isHome: true,
            isSystem: false,
          },
        });
        const templateComponents = this.templateComponents(
          dto.templateKey,
          dto.title.trim(),
          dto.description?.trim(),
        );
        if (templateComponents.length)
          await tx.builderComponent.createMany({
            data: templateComponents.map((component) => ({
              applicationId,
              pageId: page.id,
              ...component,
              createdBy: actor.id,
              updatedBy: actor.id,
            })),
          });
        const landing = await tx.landingSite.create({
          data: {
            applicationId,
            panelId: panel.id,
            enabled: dto.enabled,
            visibility: dto.visibility,
            structureMode: dto.structureMode,
            templateKey: dto.templateKey,
            title: dto.title.trim(),
            description: dto.description?.trim(),
            seo: this.json(dto.seo),
            settings: this.json(dto.settings),
            createdBy: actor.id,
            updatedBy: actor.id,
          },
        });
        await this.mutation.touchDraft(tx, applicationId, actor.id);
        await this.mutation.audit(tx, {
          actorId: actor.id,
          workspaceId: application.workspaceId,
          action: 'LANDING_SITE_CREATED',
          resource: 'LandingSite',
          resourceId: landing.id,
          newValue: {
            applicationId,
            enabled: landing.enabled,
            visibility: landing.visibility,
            templateKey: landing.templateKey,
          },
        });
        await this.mutation.event(
          tx,
          'builder.landing.created.v1',
          'LandingSite',
          landing.id,
          {
            applicationId,
            workspaceId: application.workspaceId,
            actorId: actor.id,
          },
        );
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        this.createUnique(error);
      throw error;
    }
    return this.withMessage(lang, applicationId, 'landing.created');
  }

  async applyTemplate(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    templateKey: string,
    dto: ApplyLandingTemplateDto,
  ) {
    const { application } = await this.write(actor, applicationId);
    this.canonical(application);
    this.template(templateKey);
    if (templateKey === 'blank' && dto.mode === 'APPEND')
      throw new BadRequestException({
        code: 'LANDING_TEMPLATE_EMPTY_APPEND',
        message: 'Blank template cannot be appended.',
      });
    await this.prisma.$transaction(async (tx) => {
      const landing = await this.lockLanding(tx, applicationId);
      const current = await tx.landingSite.findUniqueOrThrow({
        where: { applicationId },
        select: { id: true, title: true, description: true, version: true },
      });
      if (current.version !== dto.version) this.versionConflict();
      const home = await tx.builderPage.findFirst({
        where: {
          applicationId,
          panelId: landing.panelId,
          isHome: true,
          deletedAt: null,
        },
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
        select: { id: true },
      });
      if (!home)
        throw new ConflictException({
          code: 'LANDING_HOME_INVALID',
          message:
            'Landing site requires a home page before applying a template.',
        });
      if (dto.mode === 'REPLACE')
        await tx.builderComponent.updateMany({
          where: { applicationId, pageId: home.id, deletedAt: null },
          data: {
            deletedAt: new Date(),
            deletedBy: actor.id,
            updatedBy: actor.id,
          },
        });
      const existingCount = await tx.builderComponent.count({
        where: { applicationId, pageId: home.id, deletedAt: null },
      });
      const stamp = Date.now().toString(36);
      const components = this.templateComponents(
        templateKey,
        current.title,
        current.description ?? undefined,
      );
      if (components.length)
        await tx.builderComponent.createMany({
          data: components.map((item, index) => ({
            ...item,
            key: `${templateKey}_${stamp}_${item.key}`,
            order: existingCount + index,
            applicationId,
            pageId: home.id,
            createdBy: actor.id,
            updatedBy: actor.id,
          })),
        });
      const updated = await tx.landingSite.updateMany({
        where: { applicationId, version: dto.version },
        data: {
          templateKey,
          updatedBy: actor.id,
          version: { increment: 1 },
        },
      });
      if (!updated.count) this.versionConflict();
      await this.mutation.touchDraft(tx, applicationId, actor.id);
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        applicationId,
        action: 'LANDING_TEMPLATE_APPLIED',
        resource: 'LandingSite',
        resourceId: current.id,
        newValue: {
          templateKey,
          mode: dto.mode,
          componentCount: components.length,
        },
      });
      await this.mutation.event(
        tx,
        'builder.landing.template-applied.v1',
        'LandingSite',
        current.id,
        { applicationId, actorId: actor.id, templateKey, mode: dto.mode },
      );
    });
    return this.withMessage(lang, applicationId, 'landing.updated');
  }

  async update(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: UpdateLandingDto,
  ) {
    const { application } = await this.write(actor, applicationId);
    this.canonical(application);
    if (dto.templateKey !== undefined) this.template(dto.templateKey);
    const { version, seo, settings, ...changes } = dto;
    if (!actor.isRoot && changes.enabled === true) {
      await this.entitlements.assertFeatureEnabled(
        application.workspaceId,
        'landing.enabled',
        'LANDING_PLAN_REQUIRED',
        'Bu planda landing aktivləşdirilə bilməz. Planı yüksəldin.',
        true,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const current = await this.lockLanding(tx, applicationId);
      await this.validateSeoImage(tx, applicationId, seo);
      if (changes.enabled === true) {
        const homeCount = await tx.builderPage.count({
          where: {
            applicationId,
            panelId: current.panelId,
            isHome: true,
            status: { not: BuilderPageStatus.HIDDEN },
            deletedAt: null,
          },
        });
        if (homeCount !== 1)
          throw new ConflictException({
            code: 'LANDING_HOME_INVALID',
            message: 'Landing site requires exactly one home page.',
          });
      }
      if (
        changes.structureMode === LandingStructureMode.SINGLE_PAGE &&
        current.structureMode !== LandingStructureMode.SINGLE_PAGE
      ) {
        const pageCount = await tx.builderPage.count({
          where: {
            applicationId,
            panelId: current.panelId,
            deletedAt: null,
            status: { not: BuilderPageStatus.HIDDEN },
          },
        });
        if (pageCount > 1)
          throw new ConflictException({
            code: 'LANDING_STRUCTURE_MODE_CONFLICT',
            message:
              'Remove or hide extra landing pages before switching to single-page mode.',
          });
      }
      const updated = await tx.landingSite.updateMany({
        where: { applicationId, version },
        data: {
          ...changes,
          ...(changes.title !== undefined
            ? { title: changes.title.trim() }
            : {}),
          ...(changes.description !== undefined
            ? { description: changes.description.trim() }
            : {}),
          ...(seo !== undefined ? { seo: this.json(seo) } : {}),
          ...(settings !== undefined ? { settings: this.json(settings) } : {}),
          updatedBy: actor.id,
          version: { increment: 1 },
        },
      });
      if (!updated.count) this.versionConflict();
      await this.mutation.touchDraft(tx, applicationId, actor.id);
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        action: 'LANDING_SITE_UPDATED',
        resource: 'LandingSite',
        resourceId: current.id,
        newValue: {
          ...changes,
          seoChanged: seo !== undefined,
          settingsChanged: settings !== undefined,
        },
      });
      await this.mutation.event(
        tx,
        'builder.landing.updated.v1',
        'LandingSite',
        current.id,
        {
          applicationId,
          workspaceId: application.workspaceId,
          actorId: actor.id,
        },
      );
    });
    return this.withMessage(lang, applicationId, 'landing.updated');
  }

  async listPages(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
  ) {
    await this.policy.require(actor, applicationId);
    const landing = await this.requireLanding(applicationId);
    const pages = await this.prisma.builderPage.findMany({
      where: {
        applicationId,
        panelId: landing.panelId,
        deletedAt: null,
      },
      include: {
        components: {
          where: { deletedAt: null },
          orderBy: [{ order: 'asc' }, { id: 'asc' }],
        },
      },
      orderBy: [{ order: 'asc' }, { id: 'asc' }],
    });
    return this.response(lang, 'landing.pages.retrieved', {
      pages: pages.map((page) => this.page(page)),
    });
  }

  async createPage(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: CreateLandingPageDto,
  ) {
    const { application } = await this.write(actor, applicationId);
    const landing = await this.requireLanding(applicationId);
    const slug = dto.slug ?? this.slug(dto.name);
    this.assertPageSlugAvailable(slug);
    const key = `${LANDING_INTERNAL_IDENTIFIERS.pageKeyPrefix}${slug.replace(/-/g, '_')}`;
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        await this.lockPanel(tx, applicationId, landing.panelId);
        const count = await tx.builderPage.count({
          where: {
            applicationId,
            panelId: landing.panelId,
            deletedAt: null,
          },
        });
        if (landing.structureMode === LandingStructureMode.SINGLE_PAGE)
          throw new ConflictException({
            code: 'LANDING_SINGLE_PAGE_LIMIT',
            message:
              'Single-page landing mode stores content as ordered sections. Switch to multi-page mode to create another page.',
          });
        if (count >= 100)
          throw new BadRequestException({
            code: 'LANDING_PAGE_LIMIT_REACHED',
            message: 'A landing site can contain at most 100 active pages.',
          });
        if (dto.isHome)
          await tx.builderPage.updateMany({
            where: {
              applicationId,
              panelId: landing.panelId,
              isHome: true,
              deletedAt: null,
            },
            data: { isHome: false, version: { increment: 1 } },
          });
        const orderState = await tx.builderPage.aggregate({
          where: {
            applicationId,
            panelId: landing.panelId,
            deletedAt: null,
          },
          _max: { order: true },
        });
        const page = await tx.builderPage.create({
          data: {
            applicationId,
            panelId: landing.panelId,
            key,
            name: dto.name.trim(),
            slug,
            icon: dto.icon,
            type: BuilderPageType.CUSTOM,
            layout: { version: 1, grid: { columns: 12 } },
            presentation: this.json(dto.presentation),
            order: (orderState._max.order ?? -1) + 1,
            isHome: dto.isHome,
          },
        });
        await this.changed(tx, {
          actor,
          workspaceId: application.workspaceId,
          applicationId,
          landingId: landing.id,
          pageId: page.id,
          action: 'CREATED',
          event: 'builder.landing.page-created.v1',
        });
        return page.id;
      });
      return this.pageWithMessage(
        lang,
        applicationId,
        landing.panelId,
        id,
        'landing.page.created',
      );
    } catch (error) {
      this.pageUnique(error);
    }
  }

  async updatePage(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    pageId: string,
    dto: UpdateLandingPageDto,
  ) {
    const { application } = await this.write(actor, applicationId);
    const landing = await this.requireLanding(applicationId);
    const current = await this.findPage(applicationId, landing.panelId, pageId);
    if (dto.slug !== undefined) this.assertPageSlugAvailable(dto.slug);
    if (current.isHome && dto.isHome === false)
      throw new BadRequestException({
        code: 'LANDING_HOME_REQUIRED',
        message: 'Choose another home page before removing the current home.',
      });
    const { version, presentation, ...changes } = dto;
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.lockPanel(tx, applicationId, landing.panelId);
        if (changes.isHome)
          await tx.builderPage.updateMany({
            where: {
              applicationId,
              panelId: landing.panelId,
              id: { not: pageId },
              isHome: true,
              deletedAt: null,
            },
            data: { isHome: false, version: { increment: 1 } },
          });
        const updated = await tx.builderPage.updateMany({
          where: {
            id: pageId,
            applicationId,
            panelId: landing.panelId,
            version,
            deletedAt: null,
          },
          data: {
            ...changes,
            ...(changes.name !== undefined
              ? { name: changes.name.trim() }
              : {}),
            ...(presentation !== undefined
              ? { presentation: this.json(presentation) }
              : {}),
            version: { increment: 1 },
          },
        });
        if (!updated.count)
          throw new ConflictException({
            code: 'LANDING_PAGE_VERSION_CONFLICT',
            message: 'Landing page was changed by another request.',
          });
        await this.changed(tx, {
          actor,
          workspaceId: application.workspaceId,
          applicationId,
          landingId: landing.id,
          pageId,
          action: 'UPDATED',
          event: 'builder.landing.page-updated.v1',
        });
      });
      return this.pageWithMessage(
        lang,
        applicationId,
        landing.panelId,
        pageId,
        'landing.page.updated',
      );
    } catch (error) {
      this.pageUnique(error);
    }
  }

  async removePage(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    pageId: string,
    version: number,
  ) {
    const { application } = await this.write(actor, applicationId);
    const landing = await this.requireLanding(applicationId);
    const current = await this.findPage(applicationId, landing.panelId, pageId);
    if (current.isHome)
      throw new BadRequestException({
        code: 'LANDING_HOME_PROTECTED',
        message: 'The landing home page cannot be deleted.',
      });
    await this.prisma.$transaction(async (tx) => {
      await this.lockPanel(tx, applicationId, landing.panelId);
      const deleted = await tx.builderPage.updateMany({
        where: {
          id: pageId,
          applicationId,
          panelId: landing.panelId,
          version,
          deletedAt: null,
        },
        data: { deletedAt: new Date(), version: { increment: 1 } },
      });
      if (!deleted.count)
        throw new ConflictException({
          code: 'LANDING_PAGE_VERSION_CONFLICT',
          message: 'Landing page was changed by another request.',
        });
      await tx.builderComponent.updateMany({
        where: { applicationId, pageId, deletedAt: null },
        data: {
          deletedAt: new Date(),
          deletedBy: actor.id,
          updatedBy: actor.id,
          version: { increment: 1 },
        },
      });
      await this.changed(tx, {
        actor,
        workspaceId: application.workspaceId,
        applicationId,
        landingId: landing.id,
        pageId,
        action: 'DELETED',
        event: 'builder.landing.page-deleted.v1',
      });
    });
    return this.response(lang, 'landing.page.deleted', { id: pageId });
  }

  async submissions(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    query: ListLandingSubmissionsDto,
  ) {
    await this.write(actor, applicationId);
    const where = {
      applicationId,
      ...(query.status ? { status: query.status } : {}),
    };
    const [items, total, unread] = await this.prisma.$transaction([
      this.prisma.landingSubmission.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.landingSubmission.count({ where }),
      this.prisma.landingSubmission.count({
        where: { applicationId, status: 'NEW' },
      }),
    ]);
    return this.response(lang, 'landing.submissions.retrieved', {
      submissions: items,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        pages: Math.ceil(total / query.limit),
      },
      unread,
    });
  }

  async analytics(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    query: LandingAnalyticsQueryDto,
  ) {
    await this.write(actor, applicationId);
    const today = this.utcDay(new Date());
    const from = query.from
      ? this.utcDay(new Date(`${query.from}T00:00:00.000Z`))
      : new Date(today.getTime() - 29 * 86_400_000);
    const to = query.to
      ? this.utcDay(new Date(`${query.to}T00:00:00.000Z`))
      : today;
    const days = Math.floor((to.getTime() - from.getTime()) / 86_400_000) + 1;
    if (days < 1 || days > 366)
      throw new BadRequestException({
        code: 'LANDING_ANALYTICS_RANGE_INVALID',
        message: 'Analytics range must contain between 1 and 366 days.',
      });

    const metrics = await this.prisma.landingMetricDaily.findMany({
      where: { applicationId, day: { gte: from, lte: to } },
      orderBy: [{ day: 'asc' }, { pageKey: 'asc' }, { componentKey: 'asc' }],
      select: {
        day: true,
        pageKey: true,
        componentKey: true,
        actionType: true,
        type: true,
        count: true,
      },
    });
    const totals = { pageViews: 0, ctaClicks: 0, formSubmissions: 0 };
    const byDay = new Map<string, typeof totals>();
    const byPage = new Map<string, typeof totals>();
    const actions = new Map<string, number>();
    for (const metric of metrics) {
      const key = this.metricKey(metric.type);
      totals[key] += metric.count;
      const date = metric.day.toISOString().slice(0, 10);
      const daily = byDay.get(date) ?? {
        pageViews: 0,
        ctaClicks: 0,
        formSubmissions: 0,
      };
      daily[key] += metric.count;
      byDay.set(date, daily);
      const page = byPage.get(metric.pageKey) ?? {
        pageViews: 0,
        ctaClicks: 0,
        formSubmissions: 0,
      };
      page[key] += metric.count;
      byPage.set(metric.pageKey, page);
      if (metric.type === 'CTA_CLICK') {
        const actionKey = `${metric.componentKey}\u0000${metric.actionType}`;
        actions.set(actionKey, (actions.get(actionKey) ?? 0) + metric.count);
      }
    }

    return this.response(lang, 'landing.analytics.retrieved', {
      range: {
        from: from.toISOString().slice(0, 10),
        to: to.toISOString().slice(0, 10),
        days,
      },
      totals,
      byDay: Array.from(byDay, ([date, values]) => ({ date, ...values })),
      byPage: Array.from(byPage, ([pageKey, values]) => ({
        pageKey,
        ...values,
      })).sort((a, b) => b.pageViews - a.pageViews),
      topActions: Array.from(actions, ([key, clicks]) => {
        const [componentKey, actionType] = key.split('\u0000');
        return { componentKey, actionType, clicks };
      })
        .sort((a, b) => b.clicks - a.clicks)
        .slice(0, 20),
    });
  }

  private utcDay(date: Date) {
    return new Date(
      Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
    );
  }

  private metricKey(
    type: string,
  ): 'pageViews' | 'ctaClicks' | 'formSubmissions' {
    if (type === 'PAGE_VIEW') return 'pageViews';
    if (type === 'CTA_CLICK') return 'ctaClicks';
    return 'formSubmissions';
  }

  async updateSubmission(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    submissionId: string,
    dto: UpdateLandingSubmissionDto,
  ) {
    const { application } = await this.write(actor, applicationId);
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.landingSubmission.updateMany({
        where: { id: submissionId, applicationId, version: dto.version },
        data: { status: dto.status, version: { increment: 1 } },
      });
      if (!updated.count)
        throw new ConflictException({
          code: 'LANDING_SUBMISSION_VERSION_CONFLICT',
          message: 'Submission was changed or no longer exists.',
        });
      await this.mutation.audit(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        action: 'LANDING_SUBMISSION_STATUS_UPDATED',
        resource: 'LandingSubmission',
        resourceId: submissionId,
        newValue: { applicationId, status: dto.status },
      });
    });
    const submission = await this.prisma.landingSubmission.findFirstOrThrow({
      where: { id: submissionId, applicationId },
    });
    return this.response(lang, 'landing.submission.updated', { submission });
  }

  private async changed(
    tx: Prisma.TransactionClient,
    input: {
      actor: AuthenticatedUser;
      workspaceId: string;
      applicationId: string;
      landingId: string;
      pageId: string;
      action: string;
      event: string;
    },
  ) {
    await this.mutation.touchDraft(tx, input.applicationId, input.actor.id);
    await this.mutation.audit(tx, {
      actorId: input.actor.id,
      workspaceId: input.workspaceId,
      action: `LANDING_PAGE_${input.action}`,
      resource: 'BuilderPage',
      resourceId: input.pageId,
      newValue: {
        applicationId: input.applicationId,
        landingId: input.landingId,
      },
    });
    await this.mutation.event(tx, input.event, 'BuilderPage', input.pageId, {
      applicationId: input.applicationId,
      workspaceId: input.workspaceId,
      actorId: input.actor.id,
      landingId: input.landingId,
    });
  }

  private async read(applicationId: string) {
    const landing = await this.prisma.landingSite.findUnique({
      where: { applicationId },
      include: {
        panel: {
          include: {
            pages: {
              where: { deletedAt: null },
              orderBy: [{ order: 'asc' }, { id: 'asc' }],
              include: {
                components: {
                  where: { deletedAt: null },
                  orderBy: [{ order: 'asc' }, { id: 'asc' }],
                },
              },
            },
          },
        },
      },
    });
    if (
      landing &&
      (landing.panel.applicationId !== applicationId ||
        landing.panel.surfaceType !== ApplicationPanelSurfaceType.LANDING)
    )
      return null;
    return landing;
  }

  private async requireLanding(applicationId: string) {
    const landing = await this.prisma.landingSite.findFirst({
      where: {
        applicationId,
        panel: {
          applicationId,
          surfaceType: ApplicationPanelSurfaceType.LANDING,
        },
      },
    });
    if (!landing)
      throw new NotFoundException({
        code: 'LANDING_NOT_FOUND',
        message: 'Landing site was not found.',
      });
    return landing;
  }

  private async findPage(
    applicationId: string,
    panelId: string,
    pageId: string,
  ) {
    const page = await this.prisma.builderPage.findFirst({
      where: { id: pageId, applicationId, panelId, deletedAt: null },
    });
    if (!page)
      throw new NotFoundException({
        code: 'LANDING_PAGE_NOT_FOUND',
        message: 'Landing page was not found.',
      });
    return page;
  }

  private async pageWithMessage(
    lang: string,
    applicationId: string,
    panelId: string,
    pageId: string,
    messageKey: TranslationKey,
  ) {
    const page = await this.prisma.builderPage.findFirstOrThrow({
      where: { id: pageId, applicationId, panelId, deletedAt: null },
      include: {
        components: {
          where: { deletedAt: null },
          orderBy: [{ order: 'asc' }, { id: 'asc' }],
        },
      },
    });
    return this.response(lang, messageKey, { page: this.page(page) });
  }

  private present(
    landing: NonNullable<Awaited<ReturnType<LandingService['read']>>>,
  ) {
    return {
      id: landing.id,
      applicationId: landing.applicationId,
      enabled: landing.enabled,
      visibility: landing.visibility,
      structureMode: landing.structureMode,
      templateKey: landing.templateKey,
      title: landing.title,
      description: landing.description,
      seo: landing.seo,
      settings: landing.settings,
      version: landing.version,
      createdAt: landing.createdAt,
      updatedAt: landing.updatedAt,
      pages: landing.panel.pages.map((page) => this.page(page)),
    };
  }

  private page<
    T extends {
      id: string;
      key: string;
      name: string;
      slug: string;
      icon: string | null;
      type: BuilderPageType;
      status: BuilderPageStatus;
      layout: Prisma.JsonValue;
      presentation: Prisma.JsonValue | null;
      order: number;
      isHome: boolean;
      version: number;
      createdAt: Date;
      updatedAt: Date;
      components?: unknown[];
    },
  >(page: T) {
    return {
      id: page.id,
      key: page.key,
      name: page.name,
      slug: page.slug,
      icon: page.icon,
      type: page.type,
      status: page.status,
      layout: page.layout,
      presentation: page.presentation,
      order: page.order,
      isHome: page.isHome,
      version: page.version,
      createdAt: page.createdAt,
      updatedAt: page.updatedAt,
      ...(page.components ? { components: page.components } : {}),
    };
  }

  private write(actor: AuthenticatedUser, applicationId: string) {
    return this.policy.require(actor, applicationId, [
      WorkspaceMemberRole.OWNER,
      WorkspaceMemberRole.ADMIN,
    ]);
  }

  private async assertLandingEntitlement(workspaceId: string) {
    await this.entitlements.assertFeatureEnabled(
      workspaceId,
      'landing.enabled',
      'LANDING_PLAN_REQUIRED',
      'Bu planda landing yaradıla bilməz. Planı yüksəldin.',
      true,
    );
    const landingCount = await this.prisma.landingSite.count({
      where: {
        application: { workspaceId, deletedAt: null },
      },
    });
    await this.entitlements.assertWithinLimit(
      workspaceId,
      'landing.max',
      landingCount,
      'LANDING_PLAN_LIMIT_REACHED',
      'Plan limitinə çatdınız. Əlavə landing üçün planı yüksəldin.',
    );
  }

  private canonical(application: {
    type: ApplicationType;
    isCanonical: boolean;
  }) {
    if (
      application.type !== ApplicationType.DASHBOARD ||
      !application.isCanonical
    )
      throw new BadRequestException({
        code: 'LANDING_REQUIRES_CANONICAL_APPLICATION',
        message:
          'Landing site must belong to the canonical dashboard application.',
      });
  }

  private template(value: string) {
    if (!SUPPORTED_TEMPLATES.has(value))
      throw new BadRequestException({
        code: 'LANDING_TEMPLATE_UNSUPPORTED',
        message: 'The selected landing template is not supported.',
      });
  }

  private templateComponents(
    templateKey: string,
    title: string,
    description?: string,
  ): Array<{
    key: string;
    type: BuilderComponentType;
    componentVersion: number;
    grid: Prisma.InputJsonObject;
    config: Prisma.InputJsonObject;
    binding: Prisma.InputJsonObject;
    order: number;
  }> {
    if (templateKey === 'texnoland')
      return this.texnolandTemplateComponents(title, description);
    if (templateKey !== 'saas') return [];
    const grid = (y: number, height: number): Prisma.InputJsonObject => ({
      desktop: { x: 0, y, width: 12, height, hidden: false },
      tablet: { x: 0, y, width: 12, height, hidden: false },
      mobile: { x: 0, y, width: 12, height, hidden: false },
    });
    return [
      {
        key: 'navbar',
        type: BuilderComponentType.NAVBAR,
        componentVersion: 1,
        grid: grid(0, 1),
        config: {
          sectionName: 'Navigation',
          sectionKey: 'navigation',
          brandName: title,
        },
        binding: {},
        order: 0,
      },
      {
        key: 'hero',
        type: BuilderComponentType.HERO,
        componentVersion: 1,
        grid: grid(1, 5),
        config: {
          sectionName: 'Hero',
          sectionKey: 'hero',
          eyebrow: 'Build, launch, grow',
          title,
          description:
            description ??
            'A focused digital experience designed to turn an idea into a useful product.',
          alignment: 'CENTER',
        },
        binding: {},
        order: 1,
      },
      {
        key: 'features',
        type: BuilderComponentType.FEATURES,
        componentVersion: 1,
        grid: grid(6, 4),
        config: {
          sectionName: 'Features',
          sectionKey: 'features',
          eyebrow: 'Why us',
          title: 'Everything you need to move forward',
          description:
            'Start with a clear foundation and adapt every section to your own story.',
          columns: 3,
          items: [
            {
              icon: 'sparkles',
              title: 'Fast setup',
              description: 'Launch a polished first version without busywork.',
            },
            {
              icon: 'shield-check',
              title: 'Built for trust',
              description:
                'Present your value with a clear and credible story.',
            },
            {
              icon: 'chart-up',
              title: 'Ready to grow',
              description: 'Expand pages and content as your audience grows.',
            },
          ],
        },
        binding: {},
        order: 2,
      },
      {
        key: 'testimonials',
        type: BuilderComponentType.TESTIMONIALS,
        componentVersion: 1,
        grid: grid(10, 4),
        config: {
          sectionName: 'Testimonials',
          sectionKey: 'testimonials',
          eyebrow: 'Customer story',
          title: 'Made for real teams',
          columns: 2,
          items: [
            {
              quote:
                'We moved from an idea to a page our whole team could confidently share.',
              name: 'Aylin M.',
              role: 'Product lead',
            },
            {
              quote:
                'The structure made our message clearer from the very first draft.',
              name: 'Murad H.',
              role: 'Founder',
            },
          ],
        },
        binding: {},
        order: 3,
      },
      {
        key: 'call_to_action',
        type: BuilderComponentType.CTA,
        componentVersion: 1,
        grid: grid(14, 3),
        config: {
          sectionName: 'Call to action',
          sectionKey: 'call-to-action',
          eyebrow: 'Get started',
          title: 'Ready to build something useful?',
          description:
            'Shape this section around the next step you want visitors to take.',
          alignment: 'CENTER',
        },
        binding: {},
        order: 4,
      },
      {
        key: 'faq',
        type: BuilderComponentType.FAQ,
        componentVersion: 1,
        grid: grid(17, 5),
        config: {
          sectionName: 'Frequently asked questions',
          sectionKey: 'faq',
          eyebrow: 'FAQ',
          title: 'Common questions',
          items: [
            {
              question: 'Can I change this content?',
              answer:
                'Yes. Every section is created as an editable landing component.',
            },
            {
              question: 'Can I add more pages later?',
              answer:
                'Yes. The landing surface supports multiple public pages.',
            },
            {
              question: 'Can I preview before publishing?',
              answer:
                'Yes. Preview and published runtime are separate and safe.',
            },
          ],
        },
        binding: {},
        order: 5,
      },
      {
        key: 'contact',
        type: BuilderComponentType.CONTACT_FORM,
        componentVersion: 1,
        grid: grid(22, 5),
        config: {
          sectionName: 'Contact',
          sectionKey: 'contact',
          eyebrow: 'Contact',
          title: 'Let us start a conversation',
          description: 'Collect the details your team needs to follow up.',
          submitLabel: 'Send message',
          successMessage: 'Thank you. Your message has been received.',
          fields: [
            {
              key: 'name',
              label: 'Name',
              type: 'TEXT',
              required: true,
              placeholder: 'Your name',
            },
            {
              key: 'email',
              label: 'Email',
              type: 'EMAIL',
              required: true,
              placeholder: 'you@example.com',
            },
            {
              key: 'message',
              label: 'Message',
              type: 'TEXTAREA',
              required: true,
              placeholder: 'How can we help?',
            },
          ],
        },
        binding: {},
        order: 6,
      },
      {
        key: 'footer',
        type: BuilderComponentType.FOOTER,
        componentVersion: 1,
        grid: grid(27, 2),
        config: {
          sectionName: 'Footer',
          sectionKey: 'footer',
          brandName: title,
          description:
            description ?? 'A digital experience powered by SmartWeb.',
          copyright: `© ${new Date().getUTCFullYear()} ${title}.`,
        },
        binding: {},
        order: 7,
      },
    ];
  }

  private texnolandTemplateComponents(
    title: string,
    description?: string,
  ): ReturnType<LandingService['templateComponents']> {
    const grid = (y: number, height: number): Prisma.InputJsonObject => ({
      desktop: { x: 0, y, width: 12, height, hidden: false },
      tablet: { x: 0, y, width: 12, height, hidden: false },
      mobile: { x: 0, y, width: 12, height, hidden: false },
    });
    const component = (
      key: string,
      type: BuilderComponentType,
      order: number,
      y: number,
      height: number,
      config: Prisma.InputJsonObject,
    ) => ({
      key,
      type,
      componentVersion: 1,
      grid: grid(y, height),
      config: {
        sectionName: key,
        sectionKey: key.replaceAll('_', '-'),
        variant: 'TEXNOLAND',
        ...config,
      },
      binding: {},
      order,
    });
    const intro =
      description ??
      'Biznesinizi rəqəmsal dünyada aydın, etibarlı və təsirli şəkildə təqdim edin.';
    return [
      component('navigation', BuilderComponentType.NAVBAR, 0, 0, 1, {
        brandName: title,
        items: [
          {
            type: 'SCROLL_SECTION',
            label: 'Ana səhifə',
            targetSectionKey: 'hero',
          },
          {
            type: 'SCROLL_SECTION',
            label: 'Haqqımızda',
            targetSectionKey: 'about',
          },
          {
            type: 'SCROLL_SECTION',
            label: 'Xidmətlər',
            targetSectionKey: 'services',
          },
          {
            type: 'SCROLL_SECTION',
            label: 'Portfolio',
            targetSectionKey: 'portfolio',
          },
          {
            type: 'SCROLL_SECTION',
            label: 'Əlaqə',
            targetSectionKey: 'contact',
          },
        ],
        action: { type: 'AUTH_REGISTER', label: 'Qeydiyyat' },
      }),
      component('hero', BuilderComponentType.HERO, 1, 1, 5, {
        eyebrow: 'TEXNOLAND BUSINESS',
        title: `${title} ilə gələcəyi qurun`,
        description: intro,
        alignment: 'LEFT',
        primaryAction: {
          type: 'SCROLL_SECTION',
          label: 'Xidmətlərə bax',
          targetSectionKey: 'services',
        },
        secondaryAction: { type: 'AUTH_LOGIN', label: 'Daxil ol' },
      }),
      component('about', BuilderComponentType.TEXT, 2, 6, 3, {
        eyebrow: 'HAQQIMIZDA',
        title: 'İdeyadan işlək nəticəyə gedən tərəfdaşınız',
        body: `${intro}\n\nBu mətn blokunu şirkətinizin hekayəsi, təcrübəsi və müştəriyə verdiyi dəyər ilə əvəz edin.`,
        alignment: 'LEFT',
      }),
      component('about_visual', BuilderComponentType.IMAGE, 3, 9, 4, {
        alt: `${title} haqqında vizual`,
        caption:
          'Media kitabxanasından şirkətinizi ən yaxşı ifadə edən şəkli seçin.',
        fit: 'COVER',
      }),
      component('statistics', BuilderComponentType.FEATURES, 4, 13, 3, {
        eyebrow: 'NƏTİCƏLƏR',
        title: 'Rəqəmlərlə etibar',
        columns: 4,
        items: [
          { icon: 'users', title: '120+', description: 'Məmnun müştəri' },
          { icon: 'briefcase', title: '85+', description: 'Tamamlanan layihə' },
          { icon: 'clock', title: '8 il', description: 'Sahə təcrübəsi' },
          { icon: 'award', title: '24/7', description: 'Dəstək xidməti' },
        ],
      }),
      component('services', BuilderComponentType.FEATURES, 5, 16, 4, {
        eyebrow: 'XİDMƏTLƏR',
        title: 'Biznesiniz üçün kompleks həllər',
        description:
          'Xidmət kartlarının adını və izahını öz fəaliyyətinizə uyğunlaşdırın.',
        columns: 3,
        items: [
          {
            icon: 'monitor',
            title: 'Rəqəmsal məhsullar',
            description: 'Müasir və ölçülə bilən rəqəmsal həllər.',
          },
          {
            icon: 'chart',
            title: 'Biznes analitikası',
            description: 'Qərarları real məlumatla dəstəkləyin.',
          },
          {
            icon: 'shield',
            title: 'Texniki dəstək',
            description: 'Davamlı, təhlükəsiz və etibarlı xidmət.',
          },
        ],
      }),
      component('capabilities', BuilderComponentType.FEATURES, 6, 20, 4, {
        eyebrow: 'İMKANLAR',
        title: 'Niyə bizi seçirlər?',
        columns: 2,
        items: [
          {
            icon: 'check',
            title: 'Fərdi yanaşma',
            description: 'Hər layihə ayrıca ehtiyaclara uyğun qurulur.',
          },
          {
            icon: 'zap',
            title: 'Sürətli icra',
            description: 'Aydın mərhələlər və ölçülə bilən nəticələr.',
          },
          {
            icon: 'lock',
            title: 'Etibarlı infrastruktur',
            description:
              'Təhlükəsizlik və davamlılıq başlanğıcdan nəzərə alınır.',
          },
          {
            icon: 'headphones',
            title: 'Davamlı dəstək',
            description: 'Yayımdan sonra da komandanızın yanındayıq.',
          },
        ],
      }),
      component('portfolio', BuilderComponentType.IMAGE, 7, 24, 5, {
        alt: `${title} portfolio`,
        caption:
          'Ən yaxşı layihənizi göstərən portfolio vizualını media kitabxanasından seçin.',
        fit: 'COVER',
      }),
      component('testimonials', BuilderComponentType.TESTIMONIALS, 8, 29, 4, {
        eyebrow: 'MÜŞTƏRİ RƏYLƏRİ',
        title: 'Əməkdaşlarımız nə deyir?',
        columns: 2,
        items: [
          {
            quote:
              'Komanda ehtiyacımızı düzgün anladı və nəticəni vaxtında təqdim etdi.',
            name: 'Nümunə müştəri',
            role: 'Şirkət rəhbəri',
          },
          {
            quote:
              'İş prosesi şəffaf, nəticə isə gözləntilərimizdən yüksək oldu.',
            name: 'Nümunə tərəfdaş',
            role: 'Məhsul rəhbəri',
          },
        ],
      }),
      component('team', BuilderComponentType.FEATURES, 9, 33, 4, {
        eyebrow: 'KOMANDA',
        title: 'İşin arxasındakı insanlar',
        columns: 3,
        items: [
          {
            icon: 'user',
            title: 'Komanda üzvü',
            description: 'Baş icraçı direktor',
          },
          {
            icon: 'user',
            title: 'Komanda üzvü',
            description: 'Məhsul rəhbəri',
          },
          {
            icon: 'user',
            title: 'Komanda üzvü',
            description: 'Texnologiya rəhbəri',
          },
        ],
      }),
      component('partners', BuilderComponentType.FEATURES, 10, 37, 3, {
        eyebrow: 'TƏRƏFDAŞLAR',
        title: 'Bizə güvənən brendlər',
        columns: 4,
        items: [
          {
            icon: 'building',
            title: 'Tərəfdaş 1',
            description: 'Strateji tərəfdaş',
          },
          {
            icon: 'building',
            title: 'Tərəfdaş 2',
            description: 'Texnologiya tərəfdaşı',
          },
          {
            icon: 'building',
            title: 'Tərəfdaş 3',
            description: 'Biznes tərəfdaşı',
          },
          {
            icon: 'building',
            title: 'Tərəfdaş 4',
            description: 'Xidmət tərəfdaşı',
          },
        ],
      }),
      component('contact', BuilderComponentType.CONTACT_FORM, 11, 40, 5, {
        eyebrow: 'ƏLAQƏ',
        title: 'Layihənizi müzakirə edək',
        description:
          'Məlumatlarınızı daxil edin, komanda sizinlə əlaqə saxlasın.',
        submitLabel: 'Mesaj göndər',
        successMessage:
          'Mesajınız qəbul edildi. Tezliklə sizinlə əlaqə saxlanılacaq.',
        fields: [
          {
            key: 'name',
            label: 'Ad və soyad',
            type: 'TEXT',
            required: true,
            placeholder: 'Adınız',
          },
          {
            key: 'email',
            label: 'E-poçt',
            type: 'EMAIL',
            required: true,
            placeholder: 'name@example.com',
          },
          {
            key: 'phone',
            label: 'Telefon',
            type: 'TEL',
            required: false,
            placeholder: '+994',
          },
          {
            key: 'message',
            label: 'Mesaj',
            type: 'TEXTAREA',
            required: true,
            placeholder: 'Layihəniz haqqında qısa məlumat',
          },
        ],
      }),
      component('footer', BuilderComponentType.FOOTER, 12, 45, 2, {
        brandName: title,
        description: intro,
        copyright: `© ${new Date().getUTCFullYear()} ${title}. Bütün hüquqlar qorunur.`,
      }),
    ];
  }

  private async lockApplication(
    tx: Prisma.TransactionClient,
    applicationId: string,
  ) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Application"
      WHERE "id" = ${applicationId}::uuid AND "deletedAt" IS NULL
      FOR UPDATE
    `;
    if (!rows.length)
      throw new NotFoundException({
        code: 'APPLICATION_NOT_FOUND',
        message: 'Application was not found.',
      });
  }

  private async lockLanding(
    tx: Prisma.TransactionClient,
    applicationId: string,
  ) {
    const rows = await tx.$queryRaw<
      Array<{
        id: string;
        panelId: string;
        structureMode: LandingStructureMode;
      }>
    >`
      SELECT "id", "panelId", "structureMode" FROM "LandingSite"
      WHERE "applicationId" = ${applicationId}::uuid
      FOR UPDATE
    `;
    if (!rows.length)
      throw new NotFoundException({
        code: 'LANDING_NOT_FOUND',
        message: 'Landing site was not found.',
      });
    return rows[0];
  }

  private async lockPanel(
    tx: Prisma.TransactionClient,
    applicationId: string,
    panelId: string,
  ) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "ApplicationPanel"
      WHERE "id" = ${panelId}::uuid
        AND "applicationId" = ${applicationId}::uuid
        AND "surfaceType" = 'LANDING'
        AND "isActive" = true
      FOR UPDATE
    `;
    if (!rows.length)
      throw new NotFoundException({
        code: 'LANDING_NOT_FOUND',
        message: 'Landing site was not found.',
      });
  }

  private json(
    value: object | undefined,
  ): Prisma.InputJsonValue | typeof Prisma.JsonNull | undefined {
    return value === undefined
      ? undefined
      : Object.keys(value).length
        ? value
        : Prisma.JsonNull;
  }

  private slug(value: string) {
    const slug = value
      .trim()
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 72);
    if (!slug)
      throw new BadRequestException({
        code: 'LANDING_PAGE_SLUG_INVALID',
        message: 'Landing page name cannot produce a valid slug.',
      });
    return slug;
  }

  private assertPageSlugAvailable(slug: string) {
    if (RESERVED_HOSTED_PAGE_SLUGS.has(slug))
      throw new BadRequestException({
        code: 'LANDING_PAGE_SLUG_RESERVED',
        message: 'This page slug is reserved by the hosted application shell.',
      });
  }

  private async validateSeoImage(
    tx: Prisma.TransactionClient,
    applicationId: string,
    seo: { ogImageAssetId?: string } | undefined,
  ) {
    if (!seo?.ogImageAssetId) return;
    const asset = await tx.fileAsset.findFirst({
      where: {
        id: seo.ogImageAssetId,
        applicationId,
        status: FileAssetStatus.READY,
        deletedAt: null,
        mimeType: { startsWith: 'image/' },
      },
      select: { id: true },
    });
    if (!asset)
      throw new BadRequestException({
        code: 'LANDING_OG_IMAGE_INVALID',
        message:
          'Open Graph image must be a ready image asset from this application.',
      });
  }

  private createUnique(error: Prisma.PrismaClientKnownRequestError): never {
    const modelName =
      typeof error.meta?.modelName === 'string' ? error.meta.modelName : '';
    const rawTarget = error.meta?.target;
    const targets =
      typeof rawTarget === 'string'
        ? [rawTarget]
        : Array.isArray(rawTarget)
          ? rawTarget.filter(
              (value): value is string => typeof value === 'string',
            )
          : [];
    if (
      modelName === 'LandingSite' ||
      targets.some((target) => target.includes('LandingSite_')) ||
      (targets.length === 1 &&
        ['applicationId', 'panelId'].includes(targets[0])) ||
      (targets.length === 2 &&
        targets.includes('applicationId') &&
        targets.includes('panelId'))
    )
      this.alreadyExists();
    throw new ConflictException({
      code: 'LANDING_INTERNAL_IDENTIFIER_CONFLICT',
      message:
        'A reserved landing identifier is already occupied by another resource.',
    });
  }

  private async availablePageKey(
    tx: Prisma.TransactionClient,
    applicationId: string,
    preferredKey: string,
  ): Promise<string> {
    for (let attempt = 0; attempt <= 100; attempt += 1) {
      const key =
        attempt === 0
          ? preferredKey
          : `${preferredKey}_site${attempt === 1 ? '' : `_${attempt}`}`;
      const existing = await tx.builderPage.findUnique({
        where: { applicationId_key: { applicationId, key } },
        select: { id: true },
      });
      if (!existing) return key;
    }
    throw new ConflictException({
      code: 'LANDING_INTERNAL_IDENTIFIER_CONFLICT',
      message: 'A landing page key could not be allocated safely.',
    });
  }

  private pageUnique(error: unknown): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    )
      throw new ConflictException({
        code: 'LANDING_PAGE_SLUG_TAKEN',
        message: 'Landing page slug is already used.',
      });
    throw error;
  }

  private alreadyExists(): never {
    throw new ConflictException({
      code: 'LANDING_ALREADY_EXISTS',
      message: 'This application already has a landing site.',
    });
  }

  private versionConflict(): never {
    throw new ConflictException({
      code: 'LANDING_VERSION_CONFLICT',
      message: 'Landing site was changed by another request.',
    });
  }

  private response(
    lang: string,
    messageKey: TranslationKey,
    data: Record<string, unknown>,
  ) {
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey,
      data,
      domain: 'landing-builder',
    });
  }

  private async withMessage(
    lang: string,
    applicationId: string,
    messageKey: TranslationKey,
  ) {
    const landing = await this.read(applicationId);
    if (!landing)
      throw new NotFoundException({
        code: 'LANDING_NOT_FOUND',
        message: 'Landing site was not found.',
      });
    return this.response(lang, messageKey, {
      landing: this.present(landing),
    });
  }
}
