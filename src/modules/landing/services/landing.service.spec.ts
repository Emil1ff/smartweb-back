import {
  ApplicationPanelSurfaceType,
  ApplicationType,
  ApplicationVisibility,
  BuilderComponentType,
  BuilderPageStatus,
  LandingStructureMode,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationPolicyService } from '@/modules/applications/policies/application-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import { WorkspaceEntitlementService } from '@/modules/billing/services/workspace-entitlement.service';
import { ComponentBindingService } from '@/modules/builder/services/component-binding.service';
import { ComponentRegistryService } from '@/modules/builder/services/component-registry.service';
import { LandingService } from '@/modules/landing/services/landing.service';

describe('LandingService', () => {
  const applicationPanelCreate: jest.MockedFunction<
    (input: { data: Record<string, unknown> }) => Promise<{ id: string }>
  > = jest.fn();
  const builderPageCreate: jest.MockedFunction<
    (input: { data: Record<string, unknown> }) => Promise<{ id: string }>
  > = jest.fn();
  const builderComponentCreateMany: jest.MockedFunction<
    (input: {
      data: Array<{
        type: BuilderComponentType;
        config: Record<string, unknown>;
        binding: Record<string, unknown>;
      }>;
    }) => Promise<{ count: number }>
  > = jest.fn();
  const applicationPanel = {
    aggregate: jest.fn(),
    create: applicationPanelCreate,
  };
  const builderPage = {
    create: builderPageCreate,
    count: jest.fn(),
    findUnique: jest.fn(),
    findFirst: jest.fn(),
  };
  const builderComponent = {
    createMany: builderComponentCreateMany,
  };
  const landingSite = {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    count: jest.fn(),
    create: jest.fn(),
    updateMany: jest.fn(),
  };
  const fileAsset = {
    findFirst: jest.fn(),
  };
  const tx = {
    applicationPanel,
    builderPage,
    builderComponent,
    landingSite,
    fileAsset,
    $queryRaw: jest.fn(),
  };
  const transaction = jest.fn(
    async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
  );
  const prisma = {
    landingSite,
    builderPage,
    $transaction: transaction,
  } as unknown as PrismaService;
  const policy = {
    require: jest.fn(),
  } as unknown as ApplicationPolicyService;
  const mutation = {
    touchDraft: jest.fn(),
    audit: jest.fn(),
    event: jest.fn(),
  } as unknown as ApplicationMutationService;
  const entitlements = {
    assertFeatureEnabled: jest.fn(),
    assertWithinLimit: jest.fn(),
  } as unknown as WorkspaceEntitlementService;
  const service = new LandingService(prisma, policy, mutation, entitlements);
  const actor: AuthenticatedUser = {
    id: '4f3570d2-15d0-47f8-bf63-6001a8e536ab',
    email: 'owner@example.com',
    username: 'owner',
    isRoot: false,
    sessionId: 'session-id',
    authenticatedAt: new Date('2026-07-29T00:00:00.000Z'),
    roles: [],
    permissions: [],
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (policy.require as jest.Mock).mockResolvedValue({
      application: {
        id: 'application-id',
        workspaceId: 'workspace-id',
        type: ApplicationType.DASHBOARD,
        isCanonical: true,
      },
    });
    tx.$queryRaw.mockResolvedValue([{ id: 'application-id' }]);
    landingSite.findUnique.mockResolvedValueOnce(null).mockResolvedValue({
      id: 'landing-id',
      applicationId: 'application-id',
      panelId: 'landing-panel',
      enabled: false,
      visibility: ApplicationVisibility.PUBLIC,
      templateKey: 'saas',
      title: 'Acme Cloud',
      description: 'One workspace for every team.',
      seo: null,
      settings: null,
      version: 1,
      createdAt: new Date('2026-07-29T00:00:00.000Z'),
      updatedAt: new Date('2026-07-29T00:00:00.000Z'),
      panel: {
        applicationId: 'application-id',
        surfaceType: ApplicationPanelSurfaceType.LANDING,
        pages: [],
      },
    });
    applicationPanel.aggregate.mockResolvedValue({ _max: { order: 1 } });
    applicationPanel.create.mockResolvedValue({ id: 'landing-panel' });
    builderPage.create.mockResolvedValue({ id: 'landing-home' });
    builderPage.count.mockResolvedValue(1);
    builderPage.findUnique.mockResolvedValue(null);
    builderComponent.createMany.mockResolvedValue({ count: 8 });
    landingSite.create.mockResolvedValue({
      id: 'landing-id',
      enabled: false,
      visibility: ApplicationVisibility.PUBLIC,
      templateKey: 'saas',
    });
    landingSite.count.mockResolvedValue(0);
    landingSite.updateMany.mockResolvedValue({ count: 1 });
    landingSite.findFirst.mockResolvedValue({
      id: 'landing-id',
      applicationId: 'application-id',
      panelId: 'landing-panel',
    });
    builderPage.findFirst.mockResolvedValue({
      id: 'landing-page',
      applicationId: 'application-id',
      panelId: 'landing-panel',
      isHome: false,
      version: 1,
    });
    fileAsset.findFirst.mockResolvedValue({ id: 'asset-id' });
    (mutation.touchDraft as jest.Mock).mockResolvedValue(undefined);
    (mutation.audit as jest.Mock).mockResolvedValue(undefined);
    (mutation.event as jest.Mock).mockResolvedValue(undefined);
    (entitlements.assertFeatureEnabled as jest.Mock).mockResolvedValue(
      undefined,
    );
    (entitlements.assertWithinLimit as jest.Mock).mockResolvedValue(undefined);
  });

  it('creates one internal landing panel, home page and a valid SaaS template', async () => {
    await expect(
      service.create('en', actor, 'application-id', {
        title: 'Acme Cloud',
        description: 'One workspace for every team.',
        templateKey: 'saas',
        visibility: ApplicationVisibility.PUBLIC,
        enabled: false,
        structureMode: LandingStructureMode.SINGLE_PAGE,
      }),
    ).resolves.toMatchObject({
      success: true,
      data: {
        landing: {
          templateKey: 'saas',
          pages: [],
        },
      },
    });

    expect(applicationPanelCreate.mock.calls[0]?.[0].data).toMatchObject({
      applicationId: 'application-id',
      surfaceType: ApplicationPanelSurfaceType.LANDING,
      isDefault: false,
      isSystem: true,
    });
    expect(builderPageCreate.mock.calls[0]?.[0].data).toMatchObject({
      applicationId: 'application-id',
      panelId: 'landing-panel',
      isHome: true,
      status: BuilderPageStatus.DRAFT,
    });
    const rows = builderComponentCreateMany.mock.calls[0]?.[0].data ?? [];
    expect(rows).toHaveLength(8);
    expect(rows.map(({ type }) => type)).toEqual([
      BuilderComponentType.NAVBAR,
      BuilderComponentType.HERO,
      BuilderComponentType.FEATURES,
      BuilderComponentType.TESTIMONIALS,
      BuilderComponentType.CTA,
      BuilderComponentType.FAQ,
      BuilderComponentType.CONTACT_FORM,
      BuilderComponentType.FOOTER,
    ]);
    const binding = new ComponentBindingService(
      {} as PrismaService,
      new ComponentRegistryService(),
    );
    for (const row of rows)
      await expect(
        binding.validate({
          applicationId: 'application-id',
          type: row.type,
          componentVersion: 1,
          config: row.config,
          binding: row.binding,
        }),
      ).resolves.toMatchObject({ binding: {}, model: null });
  });

  it('creates TexnoLand as independently editable validated sections', async () => {
    await service.create('az', actor, 'application-id', {
      title: 'TexnoLand',
      description: 'Texnologiya və biznes həlləri.',
      templateKey: 'texnoland',
      visibility: ApplicationVisibility.PUBLIC,
      enabled: false,
      structureMode: LandingStructureMode.SINGLE_PAGE,
    });

    const rows = builderComponentCreateMany.mock.calls[0]?.[0].data ?? [];
    expect(rows).toHaveLength(13);
    expect(rows.map(({ config }) => config.sectionKey)).toEqual([
      'navigation',
      'hero',
      'about',
      'about-visual',
      'statistics',
      'services',
      'capabilities',
      'portfolio',
      'testimonials',
      'team',
      'partners',
      'contact',
      'footer',
    ]);
    expect(rows.every(({ config }) => config.variant === 'TEXNOLAND')).toBe(
      true,
    );

    const binding = new ComponentBindingService(
      {} as PrismaService,
      new ComponentRegistryService(),
    );
    for (const row of rows)
      await expect(
        binding.validate({
          applicationId: 'application-id',
          type: row.type,
          componentVersion: 1,
          config: row.config,
          binding: row.binding,
        }),
      ).resolves.toMatchObject({ binding: {}, model: null });
  });

  it('rejects a second landing surface', async () => {
    landingSite.findUnique.mockReset();
    landingSite.findUnique.mockResolvedValue({ id: 'existing' });

    await expect(
      service.create('en', actor, 'application-id', {
        title: 'Second site',
        templateKey: 'blank',
        visibility: ApplicationVisibility.PUBLIC,
        enabled: false,
        structureMode: LandingStructureMode.SINGLE_PAGE,
      }),
    ).rejects.toMatchObject({
      response: { code: 'LANDING_ALREADY_EXISTS' },
    });
    expect(applicationPanel.create).not.toHaveBeenCalled();
  });

  it('allows a disabled landing with a DRAFT home to be enabled before publish', async () => {
    tx.$queryRaw.mockResolvedValue([
      { id: 'landing-id', panelId: 'landing-panel' },
    ]);
    landingSite.findUnique.mockReset();
    landingSite.findUnique.mockResolvedValue({
      id: 'landing-id',
      applicationId: 'application-id',
      panelId: 'landing-panel',
      enabled: true,
      visibility: ApplicationVisibility.PUBLIC,
      templateKey: 'blank',
      title: 'Acme Cloud',
      description: null,
      seo: null,
      settings: null,
      version: 2,
      createdAt: new Date('2026-07-29T00:00:00.000Z'),
      updatedAt: new Date('2026-07-29T00:00:00.000Z'),
      panel: {
        applicationId: 'application-id',
        surfaceType: ApplicationPanelSurfaceType.LANDING,
        pages: [],
      },
    });

    await expect(
      service.update('en', actor, 'application-id', {
        version: 1,
        enabled: true,
      }),
    ).resolves.toMatchObject({
      data: { landing: { enabled: true } },
    });
    expect(builderPage.count).toHaveBeenCalledWith({
      where: {
        applicationId: 'application-id',
        panelId: 'landing-panel',
        isHome: true,
        status: { not: 'HIDDEN' },
        deletedAt: null,
      },
    });
  });

  it('fails closed when a legacy landing row points to another application panel', async () => {
    landingSite.findUnique.mockReset();
    landingSite.findUnique.mockResolvedValue({
      id: 'landing-id',
      applicationId: 'application-id',
      panelId: 'foreign-panel',
      enabled: true,
      visibility: ApplicationVisibility.PUBLIC,
      templateKey: 'blank',
      title: 'Unsafe',
      description: null,
      seo: null,
      settings: null,
      version: 1,
      createdAt: new Date('2026-07-29T00:00:00.000Z'),
      updatedAt: new Date('2026-07-29T00:00:00.000Z'),
      panel: {
        applicationId: 'another-application',
        surfaceType: ApplicationPanelSurfaceType.LANDING,
        pages: [],
      },
    });

    await expect(
      service.get('en', actor, 'application-id'),
    ).resolves.toMatchObject({
      data: { landing: null },
    });
  });

  it('accepts only a READY image owned by the same application for Open Graph metadata', async () => {
    fileAsset.findFirst.mockResolvedValue(null);

    await expect(
      service.create('en', actor, 'application-id', {
        title: 'Acme Cloud',
        templateKey: 'blank',
        visibility: ApplicationVisibility.PUBLIC,
        enabled: false,
        structureMode: LandingStructureMode.SINGLE_PAGE,
        seo: {
          ogImageAssetId: '00000000-0000-4000-8000-000000000001',
        },
      }),
    ).rejects.toMatchObject({
      response: { code: 'LANDING_OG_IMAGE_INVALID' },
    });
    expect(fileAsset.findFirst).toHaveBeenCalledWith({
      where: {
        id: '00000000-0000-4000-8000-000000000001',
        applicationId: 'application-id',
        status: 'READY',
        deletedAt: null,
        mimeType: { startsWith: 'image/' },
      },
      select: { id: true },
    });
    expect(applicationPanel.create).not.toHaveBeenCalled();
  });

  it('does not misreport an internal identifier collision as an existing landing site', async () => {
    applicationPanelCreate.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.8.0',
        meta: {
          modelName: 'ApplicationPanel',
          target: ['applicationId', 'key'],
        },
      }),
    );

    await expect(
      service.create('en', actor, 'application-id', {
        title: 'Acme Cloud',
        templateKey: 'blank',
        visibility: ApplicationVisibility.PUBLIC,
        enabled: false,
        structureMode: LandingStructureMode.SINGLE_PAGE,
      }),
    ).rejects.toMatchObject({
      response: { code: 'LANDING_INTERNAL_IDENTIFIER_CONFLICT' },
    });
  });

  it('allocates a protected fallback key when a legacy dashboard owns landing_home', async () => {
    builderPage.findUnique
      .mockResolvedValueOnce({ id: 'legacy-dashboard-page' })
      .mockResolvedValueOnce(null);

    await service.create('en', actor, 'application-id', {
      title: 'Acme Cloud',
      templateKey: 'blank',
      visibility: ApplicationVisibility.PUBLIC,
      enabled: false,
      structureMode: LandingStructureMode.SINGLE_PAGE,
    });

    expect(builderPageCreate).toHaveBeenCalledTimes(1);
    expect(builderPageCreate.mock.calls[0]?.[0].data.key).toBe(
      'landing_home_site',
    );
  });

  it('maps the LandingSite unique target to the duplicate-site conflict', async () => {
    landingSite.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.8.0',
        meta: {
          modelName: 'LandingSite',
          target: ['applicationId'],
        },
      }),
    );

    await expect(
      service.create('en', actor, 'application-id', {
        title: 'Acme Cloud',
        templateKey: 'blank',
        visibility: ApplicationVisibility.PUBLIC,
        enabled: false,
        structureMode: LandingStructureMode.SINGLE_PAGE,
      }),
    ).rejects.toMatchObject({
      response: { code: 'LANDING_ALREADY_EXISTS' },
    });
  });

  it.each(['auth', 'portal', 'privacy-policy'])(
    'rejects the hosted shell slug %s on page creation and update',
    async (slug) => {
      await expect(
        service.createPage('en', actor, 'application-id', {
          name: 'Reserved route',
          slug,
          isHome: false,
        }),
      ).rejects.toMatchObject({
        response: { code: 'LANDING_PAGE_SLUG_RESERVED' },
      });
      await expect(
        service.updatePage('en', actor, 'application-id', 'landing-page', {
          version: 1,
          slug,
        }),
      ).rejects.toMatchObject({
        response: { code: 'LANDING_PAGE_SLUG_RESERVED' },
      });
      expect(transaction).not.toHaveBeenCalled();
    },
  );
});
