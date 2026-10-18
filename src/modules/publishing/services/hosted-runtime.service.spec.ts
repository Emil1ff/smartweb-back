import { ApplicationVisibility } from '@prisma/client';
import { HostedRuntimeService } from '@/modules/publishing/services/hosted-runtime.service';

describe('HostedRuntimeService context landing metadata', () => {
  const domain = {
    id: 'domain-id',
    hostname: 'example.test',
    type: 'CUSTOM',
    isPrimary: true,
    redirectToPrimary: false,
    redirect: null,
    applicationId: 'application-id',
    application: {
      name: 'Unpublished draft name',
      slug: 'unpublished-draft-slug',
      visibility: ApplicationVisibility.PUBLIC,
      accessMode: 'SIMPLE',
      registrationMode: 'DISABLED',
      defaultLanguage: 'en',
      theme: { accent: 'draft-red' },
      publishedVersion: 7,
    },
  };

  it('reads safe landing availability from the exact published snapshot', async () => {
    const domains = { resolve: jest.fn().mockResolvedValue(domain) };
    const prisma = {
      publishedVersion: {
        findUnique: jest.fn().mockResolvedValue(
          release({
            landingSite: {
              enabled: true,
              visibility: ApplicationVisibility.PRIVATE,
              panelId: 'internal-panel-id',
              seo: { internal: true },
            },
          }),
        ),
      },
    };
    const service = new HostedRuntimeService(
      domains as never,
      {} as never,
      {} as never,
      prisma as never,
    );

    const result = await service.context('az', 'example.test');

    expect(prisma.publishedVersion.findUnique).toHaveBeenCalledWith({
      where: {
        applicationId_version: {
          applicationId: 'application-id',
          version: 7,
        },
      },
      select: {
        uiSnapshot: true,
      },
    });
    expect(result.data.application).toMatchObject({
      name: 'Published application',
      slug: 'published-application',
      defaultLanguage: 'az',
      theme: { accent: 'published-blue' },
      visibility: ApplicationVisibility.PUBLIC,
    });
    expect(result.data.landing).toEqual({
      enabled: true,
      visibility: ApplicationVisibility.PRIVATE,
    });
    expect(JSON.stringify(result.data.landing)).not.toContain('panel');
    expect(JSON.stringify(result.data.landing)).not.toContain('seo');
  });

  it('returns null only when the published snapshot has no landing surface', async () => {
    const service = new HostedRuntimeService(
      { resolve: jest.fn().mockResolvedValue(domain) } as never,
      {} as never,
      {} as never,
      {
        publishedVersion: {
          findUnique: jest
            .fn()
            .mockResolvedValue(release({ landingSite: null })),
        },
      } as never,
    );

    const result = await service.context('az', 'example.test');

    expect(result.data.landing).toBeNull();
  });

  it('normalizes corrupt published visibility to PRIVATE', async () => {
    const service = new HostedRuntimeService(
      { resolve: jest.fn().mockResolvedValue(domain) } as never,
      {} as never,
      {} as never,
      {
        publishedVersion: {
          findUnique: jest.fn().mockResolvedValue(
            release({
              landingSite: { enabled: true, visibility: 'INVALID' },
            }),
          ),
        },
      } as never,
    );

    const result = await service.context('az', 'example.test');

    expect(result.data.landing).toEqual({
      enabled: true,
      visibility: ApplicationVisibility.PRIVATE,
    });
  });

  it('fails closed when public metadata is missing from the release', async () => {
    const service = new HostedRuntimeService(
      { resolve: jest.fn().mockResolvedValue(domain) } as never,
      {} as never,
      {} as never,
      {
        publishedVersion: {
          findUnique: jest.fn().mockResolvedValue({
            uiSnapshot: {
              formatVersion: 1,
              content: { panels: [], pages: [] },
            },
          }),
        },
      } as never,
    );

    await expect(service.context('az', 'example.test')).rejects.toMatchObject({
      response: { code: 'HOSTED_APPLICATION_NOT_FOUND' },
    });
  });

  function release(content: Record<string, unknown>) {
    return {
      uiSnapshot: {
        formatVersion: 1,
        content: {
          id: 'application-id',
          name: 'Published application',
          slug: 'published-application',
          defaultLanguage: 'az',
          theme: { accent: 'published-blue' },
          panels: [],
          pages: [],
          ...content,
        },
      },
      schemaSnapshot: { formatVersion: 1, models: [], relations: [] },
      capabilityManifest: { formatVersion: 1, capabilities: [] },
    };
  }
});
