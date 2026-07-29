import {
  ApplicationPanelSurfaceType,
  ApplicationVisibility,
  BuilderComponentType,
  BuilderPageStatus,
} from '@prisma/client';
import { ComponentRegistryService } from '@/modules/builder/services/component-registry.service';
import { LandingRuntimePresenter } from '@/modules/publishing/services/landing-runtime.presenter';
import type { PublishingSnapshot } from '@/modules/publishing/services/publishing-compiler.service';

describe('LandingRuntimePresenter', () => {
  const presenter = new LandingRuntimePresenter(new ComponentRegistryService());

  it('returns only safe landing metadata and presentational components', () => {
    const result = presenter.page(snapshot(), 'home', {
      requireEnabled: true,
      publishedVersion: 4,
    });
    const serialized = JSON.stringify(result);

    expect(result.navigation).toHaveLength(1);
    expect(result.page.components).toHaveLength(1);
    expect(result.page.components[0]).toMatchObject({
      type: BuilderComponentType.HERO,
      config: {
        title: 'Welcome',
        primaryAction: {
          type: 'NAVIGATE',
          targetPageSlug: 'home',
        },
      },
    });
    expect(serialized).not.toContain('targetPageId');
    expect(serialized).not.toContain('model-secret');
    expect(serialized).not.toContain('permission-secret');
    expect(serialized).not.toContain('accessPolicy');
    expect(serialized).not.toContain('"binding"');
    expect(serialized).not.toContain('"models"');
    expect(serialized).not.toContain('"relations"');
    expect(serialized).not.toContain('"roles"');
  });

  it('does not expose dashboard pages in landing bootstrap', () => {
    const result = presenter.bootstrap(snapshot(), {
      requireEnabled: true,
      publishedVersion: 4,
    });

    expect(result.pages.map(({ slug }) => slug)).toEqual(['home']);
  });

  it('omits hidden pages from navigation but keeps their direct live URL', () => {
    const value = snapshot();
    const home = value.pages.find(({ id }) => id === 'landing-home');
    if (!home) throw new Error('Landing fixture is incomplete.');
    value.pages.push({
      ...home,
      id: 'landing-hidden',
      key: 'landing_hidden',
      name: 'Hidden',
      slug: 'hidden',
      status: BuilderPageStatus.HIDDEN,
      isHome: false,
      components: [],
    });
    home.components[0] = {
      ...home.components[0],
      config: {
        title: 'Welcome',
        primaryAction: {
          type: 'NAVIGATE',
          targetPageId: 'landing-hidden',
        },
      },
    };

    const bootstrap = presenter.bootstrap(value, {
      requireEnabled: true,
      publishedVersion: 4,
    });
    expect(bootstrap.pages.map(({ slug }) => slug)).toEqual(['home']);
    const homeRuntime = presenter.page(value, 'home', {
      requireEnabled: true,
      publishedVersion: 4,
    });
    expect(homeRuntime.page.components[0]).toMatchObject({
      config: {
        primaryAction: {
          type: 'NAVIGATE',
          targetPageSlug: 'hidden',
        },
      },
    });
    expect(JSON.stringify(homeRuntime)).not.toContain('landing-hidden');
    const direct = presenter.page(value, 'hidden', {
      requireEnabled: true,
      publishedVersion: 4,
    });
    expect(direct.page.slug).toBe('hidden');
    expect(direct.navigation.map(({ slug }) => slug)).toEqual(['home']);
  });

  function snapshot() {
    return {
      id: 'application-id',
      name: 'SmartWeb',
      slug: 'smartweb',
      defaultLanguage: 'az',
      theme: { accent: 'blue' },
      landingSite: {
        panelId: 'landing-panel',
        enabled: true,
        visibility: ApplicationVisibility.PUBLIC,
        title: 'SmartWeb landing',
        description: 'Build without code.',
        templateKey: 'blank',
        seo: { title: 'SmartWeb' },
        settings: { showPoweredBy: true },
      },
      panels: [
        {
          id: 'dashboard-panel',
          surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
          isActive: true,
        },
        {
          id: 'landing-panel',
          surfaceType: ApplicationPanelSurfaceType.LANDING,
          isActive: true,
        },
      ],
      pages: [
        {
          id: 'dashboard-home',
          panelId: 'dashboard-panel',
          key: 'dashboard_home',
          name: 'Dashboard',
          slug: 'dashboard',
          icon: null,
          type: 'DASHBOARD',
          status: BuilderPageStatus.ACTIVE,
          order: 0,
          isHome: true,
          layout: {},
          presentation: null,
          components: [],
        },
        {
          id: 'landing-home',
          panelId: 'landing-panel',
          key: 'landing_home',
          name: 'Home',
          slug: 'home',
          icon: null,
          type: 'CUSTOM',
          status: BuilderPageStatus.ACTIVE,
          order: 0,
          isHome: true,
          layout: { version: 1, grid: { columns: 12 } },
          presentation: { title: 'Home' },
          components: [
            {
              id: 'hero-id',
              key: 'hero',
              type: BuilderComponentType.HERO,
              componentVersion: 1,
              grid: {},
              config: {
                title: 'Welcome',
                primaryAction: {
                  type: 'NAVIGATE',
                  targetPageId: 'landing-home',
                  accessPolicy: {
                    permissionCode: 'permission-secret',
                  },
                },
              },
              binding: {},
              accessPolicy: null,
              order: 0,
            },
            {
              id: 'table-id',
              key: 'table',
              type: BuilderComponentType.TABLE,
              componentVersion: 1,
              grid: {},
              config: { title: 'Internal model' },
              binding: { modelId: 'model-secret' },
              accessPolicy: null,
              order: 1,
            },
          ],
        },
      ],
      models: [{ id: 'model-secret', key: 'secret' }],
      relations: [{ id: 'relation-secret' }],
      accessRoles: [{ id: 'role-secret' }],
      accessPermissions: [{ code: 'permission-secret' }],
    } as unknown as PublishingSnapshot;
  }
});
