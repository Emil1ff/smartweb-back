import { BadRequestException } from '@nestjs/common';
import {
  ApplicationPanelSurfaceType,
  BuilderComponentType,
  FileAssetAccess,
  FileAssetStatus,
} from '@prisma/client';
import { ComponentBindingService } from '@/modules/builder/services/component-binding.service';
import { ComponentRegistryService } from '@/modules/builder/services/component-registry.service';

describe('ComponentBindingService presentational components', () => {
  const prisma = {
    dataModel: {
      findFirst: jest.fn(),
    },
    builderPage: {
      count: jest.fn(),
    },
    fileAsset: {
      count: jest.fn(),
    },
  };
  const service = new ComponentBindingService(
    prisma as never,
    new ComponentRegistryService(),
  );

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.dataModel.findFirst.mockReset();
    prisma.builderPage.count.mockResolvedValue(1);
    prisma.fileAsset.count.mockResolvedValue(1);
  });

  it('accepts an application-public image asset for landing media', async () => {
    const assetId = '11111111-1111-4111-8111-111111111111';
    const result = await service.validate({
      applicationId: 'application-id',
      type: BuilderComponentType.IMAGE,
      componentVersion: 1,
      config: { assetId, alt: 'Hospital entrance' },
      binding: {},
    });

    expect(result.config).toEqual({ assetId, alt: 'Hospital entrance' });
    expect(prisma.fileAsset.count).toHaveBeenCalledWith({
      where: {
        applicationId: 'application-id',
        access: FileAssetAccess.APPLICATION_PUBLIC,
        deletedAt: null,
        id: { in: [assetId] },
        mimeType: { startsWith: 'image/' },
        status: FileAssetStatus.READY,
      },
    });
  });

  it('rejects private, missing or foreign landing media', async () => {
    prisma.fileAsset.count.mockResolvedValue(0);
    await expect(
      service.validate({
        applicationId: 'application-id',
        type: BuilderComponentType.HERO,
        componentVersion: 1,
        config: {
          title: 'Hospital',
          imageAssetId: '11111111-1111-4111-8111-111111111111',
        },
        binding: {},
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('normalizes a HERO to an empty binding without querying a model', async () => {
    const result = await service.validate({
      applicationId: 'application-id',
      type: BuilderComponentType.HERO,
      componentVersion: 1,
      config: {
        eyebrow: 'No-code platform',
        title: 'Build a production system',
        alignment: 'CENTER',
        imageUrl: 'https://cdn.example.com/hero.webp',
        primaryAction: {
          type: 'NAVIGATE',
          label: 'Explore',
          targetPageId: 'page-id',
        },
      },
      binding: {},
    });

    expect(result.binding).toEqual({});
    expect(result.model).toBeNull();
    expect(prisma.dataModel.findFirst).not.toHaveBeenCalled();
    expect(prisma.builderPage.count).toHaveBeenCalledTimes(1);
  });

  it('supports section, auth and external landing actions without page lookups', async () => {
    const result = await service.validate({
      applicationId: 'application-id',
      type: BuilderComponentType.NAVBAR,
      componentVersion: 1,
      config: {
        sectionName: 'Main navigation',
        sectionKey: 'main-navigation',
        brandName: 'SmartWeb',
        items: [
          {
            type: 'SCROLL_SECTION',
            label: 'Features',
            targetSectionKey: 'features',
          },
          { type: 'AUTH_LOGIN', label: 'Login' },
          { type: 'AUTH_REGISTER', label: 'Register' },
          {
            type: 'OPEN_URL',
            label: 'Docs',
            url: 'https://example.com/docs',
            newTab: true,
          },
        ],
      },
      binding: {},
    });

    expect(result.config).toEqual({
      sectionName: 'Main navigation',
      sectionKey: 'main-navigation',
      brandName: 'SmartWeb',
      items: [
        {
          type: 'SCROLL_SECTION',
          label: 'Features',
          targetSectionKey: 'features',
        },
        { type: 'AUTH_LOGIN', label: 'Login' },
        { type: 'AUTH_REGISTER', label: 'Register' },
        {
          type: 'OPEN_URL',
          label: 'Docs',
          url: 'https://example.com/docs',
          newTab: true,
        },
      ],
    });
    expect(prisma.builderPage.count).not.toHaveBeenCalled();
  });

  it('rejects a landing action when the target is not on the landing surface', async () => {
    prisma.builderPage.count.mockResolvedValue(0);

    await expect(
      service.validate({
        applicationId: 'application-id',
        type: BuilderComponentType.HERO,
        componentVersion: 1,
        config: {
          title: 'Landing',
          primaryAction: {
            type: 'NAVIGATE',
            label: 'Unsafe dashboard link',
            targetPageId: 'dashboard-page-id',
          },
        },
        binding: {},
      }),
    ).rejects.toMatchObject({
      response: { code: 'COMPONENT_ACTION_TARGET_INVALID' },
    });
    expect(prisma.builderPage.count).toHaveBeenCalledWith({
      where: {
        applicationId: 'application-id',
        id: { in: ['dashboard-page-id'] },
        deletedAt: null,
        panel: {
          surfaceType: ApplicationPanelSurfaceType.LANDING,
        },
      },
    });
  });

  it('rejects a dashboard action when the target is not on a dashboard surface', async () => {
    prisma.builderPage.count.mockResolvedValue(0);
    prisma.dataModel.findFirst.mockResolvedValue({
      id: 'model-id',
      fields: [],
    });

    await expect(
      service.validate({
        applicationId: 'application-id',
        type: BuilderComponentType.STATISTIC,
        componentVersion: 1,
        config: {
          label: 'Records',
          action: {
            type: 'NAVIGATE',
            label: 'Unsafe landing link',
            targetPageId: 'landing-page-id',
          },
        },
        binding: {
          modelId: 'model-id',
          aggregation: 'COUNT',
          filters: [],
        },
      }),
    ).rejects.toMatchObject({
      response: { code: 'COMPONENT_ACTION_TARGET_INVALID' },
    });
    expect(prisma.builderPage.count).toHaveBeenCalledWith({
      where: {
        applicationId: 'application-id',
        id: { in: ['landing-page-id'] },
        deletedAt: null,
        panel: {
          surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
        },
      },
    });
  });

  it('rejects model or arbitrary binding keys for NONE data sources', async () => {
    await expect(
      service.validate({
        applicationId: 'application-id',
        type: BuilderComponentType.TEXT,
        componentVersion: 1,
        config: { title: 'About us', body: 'Safe content.' },
        binding: { modelId: 'model-id' },
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'COMPONENT_CONFIG_UNKNOWN_KEYS',
      },
    });

    expect(prisma.dataModel.findFirst).not.toHaveBeenCalled();
  });

  it('validates nested FEATURES items and strips no unapproved structure', async () => {
    const result = await service.validate({
      applicationId: 'application-id',
      type: BuilderComponentType.FEATURES,
      componentVersion: 1,
      config: {
        title: 'Why SmartWeb',
        columns: 3,
        items: [
          {
            icon: 'sparkles',
            title: 'Visual builder',
            description: 'Build pages without code.',
          },
        ],
      },
      binding: {},
    });

    expect(result.config).toEqual({
      title: 'Why SmartWeb',
      columns: 3,
      items: [
        {
          icon: 'sparkles',
          title: 'Visual builder',
          description: 'Build pages without code.',
        },
      ],
    });
  });

  it.each([
    {
      type: BuilderComponentType.IMAGE,
      config: { src: 'javascript:alert(1)', alt: 'Unsafe image' },
    },
    {
      type: BuilderComponentType.FAQ,
      config: {
        items: [{ question: 'Question', answer: 'Answer', html: '<script />' }],
      },
    },
    {
      type: BuilderComponentType.CONTACT_FORM,
      config: {
        fields: [
          {
            key: 'topic',
            label: 'Topic',
            type: 'TEXT',
            options: ['Invalid for text'],
          },
        ],
      },
    },
  ])('rejects unsafe or unknown presentational config %#', async (input) => {
    await expect(
      service.validate({
        applicationId: 'application-id',
        type: input.type,
        componentVersion: 1,
        config: input.config,
        binding: {},
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
