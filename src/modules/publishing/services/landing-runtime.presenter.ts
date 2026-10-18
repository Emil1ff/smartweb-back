import { Injectable, NotFoundException } from '@nestjs/common';
import {
  ApplicationPanelSurfaceType,
  ApplicationVisibility,
  BuilderPageStatus,
  Prisma,
} from '@prisma/client';
import { ComponentRegistryService } from '@/modules/builder/services/component-registry.service';
import type { PublishingSnapshot } from '@/modules/publishing/services/publishing-compiler.service';

type LandingPresentationSnapshot = Pick<
  PublishingSnapshot,
  | 'id'
  | 'name'
  | 'slug'
  | 'defaultLanguage'
  | 'theme'
  | 'landingSite'
  | 'panels'
  | 'pages'
>;

@Injectable()
export class LandingRuntimePresenter {
  constructor(private readonly registry: ComponentRegistryService) {}

  bootstrap(
    snapshot: LandingPresentationSnapshot,
    options: {
      requireEnabled: boolean;
      publishedVersion?: number;
      visibility?: ApplicationVisibility;
    },
  ) {
    const { landing, navigationPages } = this.resolve(
      snapshot,
      options.requireEnabled,
    );
    return {
      application: this.application(snapshot, options.publishedVersion),
      landing: this.landing(landing, options.visibility ?? landing.visibility),
      pages: navigationPages.map((page) => this.pageSummary(page)),
    };
  }

  page(
    snapshot: LandingPresentationSnapshot,
    pageSlug: string,
    options: {
      requireEnabled: boolean;
      publishedVersion?: number;
      visibility?: ApplicationVisibility;
    },
  ) {
    const { landing, pages, navigationPages } = this.resolve(
      snapshot,
      options.requireEnabled,
    );
    const page = pages.find(({ slug }) => slug === pageSlug);
    if (!page) this.missing();
    const pageSlugs = new Map(pages.map((item) => [item.id, item.slug]));
    return {
      application: this.application(snapshot, options.publishedVersion),
      landing: this.landing(landing, options.visibility ?? landing.visibility),
      navigation: navigationPages.map((item) => this.pageSummary(item)),
      page: {
        ...this.pageSummary(page),
        type: page.type,
        layout: this.safeJson(page.layout),
        presentation: this.safeJson(page.presentation),
        components: page.components
          .filter((component) => this.isPresentational(component))
          .map((component) => ({
            id: component.id,
            key: component.key,
            type: component.type,
            componentVersion: component.componentVersion,
            grid: component.grid,
            config: this.safeJson(component.config, pageSlugs),
            order: component.order,
          })),
      },
    };
  }

  private resolve(
    snapshot: LandingPresentationSnapshot,
    requireEnabled: boolean,
  ) {
    const landing = snapshot.landingSite;
    if (!landing || (requireEnabled && !landing.enabled)) this.missing();
    const panel = snapshot.panels.find(
      (item) =>
        item.id === landing.panelId &&
        item.isActive &&
        item.surfaceType === ApplicationPanelSurfaceType.LANDING,
    );
    if (!panel) this.missing();
    const pages = snapshot.pages
      .filter(
        ({ panelId, status }) =>
          panelId === panel.id &&
          (!requireEnabled || status !== BuilderPageStatus.DRAFT),
      )
      .sort((left, right) => left.order - right.order);
    if (!pages.length) this.missing();
    const navigationPages = requireEnabled
      ? pages.filter(({ status }) => status === BuilderPageStatus.ACTIVE)
      : pages;
    return { landing, pages, navigationPages };
  }

  private isPresentational(
    component: LandingPresentationSnapshot['pages'][number]['components'][number],
  ) {
    try {
      return (
        this.registry.resolve(component.type, component.componentVersion)
          .dataSource === 'NONE'
      );
    } catch {
      return false;
    }
  }

  private application(
    snapshot: LandingPresentationSnapshot,
    publishedVersion?: number,
  ) {
    return {
      id: snapshot.id,
      name: snapshot.name,
      slug: snapshot.slug,
      defaultLanguage: snapshot.defaultLanguage,
      theme: snapshot.theme,
      ...(publishedVersion === undefined ? {} : { publishedVersion }),
    };
  }

  private landing(
    landing: NonNullable<LandingPresentationSnapshot['landingSite']>,
    visibility: ApplicationVisibility,
  ) {
    return {
      title: landing.title,
      description: landing.description,
      templateKey: landing.templateKey,
      structureMode: landing.structureMode,
      visibility,
      seo: this.safeJson(landing.seo),
      settings: this.safeJson(landing.settings),
    };
  }

  private pageSummary(page: LandingPresentationSnapshot['pages'][number]) {
    return {
      id: page.id,
      key: page.key,
      name: page.name,
      slug: page.slug,
      icon: page.icon,
      order: page.order,
      isHome: page.isHome,
      presentation: this.safeJson(page.presentation),
    };
  }

  private safeJson(
    value: unknown,
    pageSlugs?: ReadonlyMap<string, string>,
  ): Prisma.JsonValue | null {
    if (Array.isArray(value))
      return value.map((item) => this.safeJson(item, pageSlugs));
    if (value && typeof value === 'object') {
      const result: Record<string, Prisma.JsonValue | null> = {};
      for (const [key, item] of Object.entries(value)) {
        if (
          ['accessPolicy', 'modelId', 'permissionCode', 'recordScope'].includes(
            key,
          )
        )
          continue;
        if (key === 'targetPageId') {
          const slug =
            typeof item === 'string' ? pageSlugs?.get(item) : undefined;
          if (slug) result.targetPageSlug = slug;
          continue;
        }
        result[key] = this.safeJson(item, pageSlugs);
      }
      return result;
    }
    return value ?? null;
  }

  private missing(): never {
    throw new NotFoundException({
      code: 'LANDING_RUNTIME_NOT_FOUND',
      message: 'Landing runtime content was not found.',
    });
  }
}
