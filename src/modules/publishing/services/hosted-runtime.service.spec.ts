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
      name: 'Example',
      slug: 'example',
      visibility: ApplicationVisibility.PUBLIC,
      accessMode: 'SIMPLE',
      registrationMode: 'DISABLED',
      defaultLanguage: 'az',
      theme: {},
      publishedVersion: 7,
    },
  };

  it('reads safe landing availability from the exact published snapshot', async () => {
    const domains = { resolve: jest.fn().mockResolvedValue(domain) };
    const prisma = {
      publishedVersion: {
        findUnique: jest.fn().mockResolvedValue({
          snapshot: {
            landingSite: {
              enabled: true,
              visibility: ApplicationVisibility.PRIVATE,
              panelId: 'internal-panel-id',
              seo: { internal: true },
            },
          },
        }),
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
      select: { snapshot: true },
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
          findUnique: jest.fn().mockResolvedValue({
            snapshot: { landingSite: null },
          }),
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
          findUnique: jest.fn().mockResolvedValue({
            snapshot: {
              landingSite: { enabled: true, visibility: 'INVALID' },
            },
          }),
        },
      } as never,
    );

    const result = await service.context('az', 'example.test');

    expect(result.data.landing).toEqual({
      enabled: true,
      visibility: ApplicationVisibility.PRIVATE,
    });
  });
});
