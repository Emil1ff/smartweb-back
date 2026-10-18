import { ApplicationPanelSurfaceType, ApplicationStatus } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import { LandingRuntimePresenter } from '@/modules/publishing/services/landing-runtime.presenter';
import { PreviewRuntimeService } from '@/modules/publishing/services/preview-runtime.service';
import { PublishingCompilerService } from '@/modules/publishing/services/publishing-compiler.service';

describe('PreviewRuntimeService surface isolation', () => {
  const rawToken = 'a'.repeat(43);
  const snapshot = {
    id: 'application-id',
    name: 'SmartWeb',
    slug: 'smartweb',
    type: 'DASHBOARD',
    status: 'DRAFT',
    visibility: 'PUBLIC',
    accessMode: 'SIMPLE',
    panelMode: 'SINGLE',
    registrationMode: 'CLOSED',
    defaultLanguage: 'az',
    theme: {},
    draft: { revision: 5 },
    panels: [
      {
        id: 'dashboard-panel',
        surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
        isActive: true,
        slug: 'admin',
        accessPolicy: null,
      },
      {
        id: 'landing-panel',
        surfaceType: ApplicationPanelSurfaceType.LANDING,
        isActive: true,
        slug: 'landing',
        accessPolicy: null,
      },
    ],
    pages: [
      {
        id: 'dashboard-home',
        panelId: 'dashboard-panel',
        slug: 'home',
        components: [],
      },
      {
        id: 'landing-home',
        panelId: 'landing-panel',
        slug: 'home',
        components: [],
      },
    ],
    models: [],
    relations: [],
  };
  const prisma = {
    previewToken: {
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
  };
  const compiler = {
    snapshot: jest.fn(),
    validate: jest.fn().mockReturnValue([]),
  };
  const landingPresenter = {
    bootstrap: jest.fn().mockReturnValue({
      application: {},
      landing: {},
      pages: [],
    }),
    page: jest.fn().mockReturnValue({
      application: {},
      landing: {},
      navigation: [],
      page: {},
    }),
  };
  const service = new PreviewRuntimeService(
    prisma as unknown as PrismaService,
    compiler as unknown as PublishingCompilerService,
    landingPresenter as unknown as LandingRuntimePresenter,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.previewToken.findUnique.mockResolvedValue({
      id: 'token-id',
      applicationId: 'application-id',
      draftRevision: 5,
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      application: {
        deletedAt: null,
        status: ApplicationStatus.DRAFT_ONLY,
        workspace: { deletedAt: null },
      },
    });
    prisma.previewToken.updateMany.mockResolvedValue({ count: 1 });
    compiler.snapshot.mockResolvedValue(snapshot);
    compiler.validate.mockReturnValue([]);
  });

  it('keeps landing panels out of dashboard preview bootstrap and page routes', async () => {
    const response = await service.bootstrap('az', rawToken);
    const data = response.data as { panels: Array<{ id: string }> };

    expect(response).toMatchObject({
      domain: 'dashboard-builder',
      message: 'Önizləmə başlanğıc məlumatları uğurla əldə edildi.',
    });
    expect(data.panels.map(({ id }) => id)).toEqual(['dashboard-panel']);
    await expect(
      service.page('az', rawToken, 'admin', 'home'),
    ).resolves.toMatchObject({
      domain: 'dashboard-builder',
      message: 'Önizləmə səhifəsi uğurla əldə edildi.',
    });
    await expect(
      service.page('az', rawToken, 'landing', 'home'),
    ).rejects.toMatchObject({
      response: { code: 'PREVIEW_PAGE_NOT_FOUND' },
    });
  });

  it('uses the same preview token lifecycle for safe landing preview', async () => {
    const response = await service.landingBootstrap('az', rawToken);
    const data = response.data as {
      preview: Record<string, unknown>;
      application: Record<string, unknown>;
    };

    expect(landingPresenter.bootstrap).toHaveBeenCalledWith(snapshot, {
      requireEnabled: false,
    });
    expect(response).toMatchObject({
      domain: 'landing-preview',
      message: 'Landing önizləməsi uğurla əldə edildi.',
    });
    expect(data.preview).toMatchObject({
      id: 'token-id',
      draftRevision: 5,
    });
    expect(data.preview.expiresAt).toBeInstanceOf(Date);
    expect(data.preview).not.toHaveProperty('issues');
    await expect(
      service.landingPage('az', rawToken, 'home'),
    ).resolves.toMatchObject({
      domain: 'landing-preview',
      message: 'Landing önizləmə səhifəsi uğurla əldə edildi.',
    });
  });

  it('rejects a dashboard preview after its application is soft-deleted', async () => {
    prisma.previewToken.findUnique.mockResolvedValue({
      id: 'token-id',
      applicationId: 'application-id',
      draftRevision: 5,
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      application: {
        deletedAt: new Date(),
        status: ApplicationStatus.ARCHIVED,
        workspace: { deletedAt: null },
      },
    });

    await expect(service.bootstrap('az', rawToken)).rejects.toMatchObject({
      response: { code: 'PREVIEW_TOKEN_NOT_FOUND' },
    });
    expect(compiler.snapshot).not.toHaveBeenCalled();
    expect(prisma.previewToken.updateMany).not.toHaveBeenCalled();
  });

  it('rejects preview access after the parent workspace is soft-deleted', async () => {
    prisma.previewToken.findUnique.mockResolvedValue({
      id: 'token-id',
      applicationId: 'application-id',
      draftRevision: 5,
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      application: {
        deletedAt: null,
        status: ApplicationStatus.DRAFT_ONLY,
        workspace: { deletedAt: new Date() },
      },
    });

    await expect(service.bootstrap('az', rawToken)).rejects.toMatchObject({
      response: { code: 'PREVIEW_TOKEN_NOT_FOUND' },
    });
    expect(compiler.snapshot).not.toHaveBeenCalled();
    expect(prisma.previewToken.updateMany).not.toHaveBeenCalled();
  });

  it('rejects a landing preview when its application is suspended', async () => {
    prisma.previewToken.findUnique.mockResolvedValue({
      id: 'token-id',
      applicationId: 'application-id',
      draftRevision: 5,
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      application: {
        deletedAt: null,
        status: ApplicationStatus.SUSPENDED,
        workspace: { deletedAt: null },
      },
    });

    await expect(
      service.landingBootstrap('az', rawToken),
    ).rejects.toMatchObject({
      response: { code: 'PREVIEW_TOKEN_NOT_FOUND' },
    });
    expect(compiler.snapshot).not.toHaveBeenCalled();
    expect(prisma.previewToken.updateMany).not.toHaveBeenCalled();
  });
});
