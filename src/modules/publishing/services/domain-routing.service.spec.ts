import { DomainMappingStatus, DomainMappingType } from '@prisma/client';
import { DomainRoutingService } from '@/modules/publishing/services/domain-routing.service';

describe('DomainRoutingService primary redirect', () => {
  const baseMapping = {
    id: 'platform-domain',
    hostname: 'app.smartweb.test',
    type: DomainMappingType.PLATFORM,
    isPrimary: false,
    redirectToPrimary: false,
    applicationId: 'app-1',
    application: {
      workspaceId: 'ws-1',
      name: 'App',
      slug: 'app',
      visibility: 'PUBLIC',
      accessMode: 'SIMPLE',
      registrationMode: 'DISABLED',
      defaultLanguage: 'az',
      theme: {},
      publishedVersion: 1,
    },
  };

  function service(findFirst: jest.Mock) {
    return new DomainRoutingService({
      domainMapping: { findFirst },
    } as never);
  }

  it('redirects PLATFORM host to primary ACTIVE CUSTOM domain', async () => {
    const findFirst = jest
      .fn()
      .mockResolvedValueOnce(baseMapping)
      .mockResolvedValueOnce({
        hostname: 'crm.company.test',
        type: DomainMappingType.CUSTOM,
      });

    const result = await service(findFirst).resolve('app.smartweb.test');

    expect(result.redirect).toEqual({
      hostname: 'crm.company.test',
      statusCode: 308,
    });
    expect(findFirst).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        // Jest asymmetric matchers are intentionally typed as `any`.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        where: expect.objectContaining({
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          application: expect.objectContaining({
            workspace: { deletedAt: null },
          }),
        }),
      }),
    );
    expect(findFirst).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        // Jest asymmetric matchers are intentionally typed as `any`.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        where: expect.objectContaining({
          applicationId: 'app-1',
          status: DomainMappingStatus.ACTIVE,
          isPrimary: true,
        }),
      }),
    );
  });

  it('redirects secondary host when redirectToPrimary is set', async () => {
    const findFirst = jest
      .fn()
      .mockResolvedValueOnce({
        ...baseMapping,
        id: 'secondary',
        hostname: 'alt.company.test',
        type: DomainMappingType.CUSTOM,
        redirectToPrimary: true,
      })
      .mockResolvedValueOnce({
        hostname: 'crm.company.test',
        type: DomainMappingType.CUSTOM,
      });

    const result = await service(findFirst).resolve('alt.company.test');

    expect(result.redirect).toEqual({
      hostname: 'crm.company.test',
      statusCode: 308,
    });
  });

  it('does not redirect when current host is already primary', async () => {
    const findFirst = jest.fn().mockResolvedValueOnce({
      ...baseMapping,
      isPrimary: true,
      type: DomainMappingType.CUSTOM,
      hostname: 'crm.company.test',
    });

    const result = await service(findFirst).resolve('crm.company.test');

    expect(result.redirect).toBeNull();
    expect(findFirst).toHaveBeenCalledTimes(1);
  });

  it('does not redirect CUSTOM secondary without redirectToPrimary', async () => {
    const findFirst = jest
      .fn()
      .mockResolvedValueOnce({
        ...baseMapping,
        hostname: 'alt.company.test',
        type: DomainMappingType.CUSTOM,
        redirectToPrimary: false,
      })
      .mockResolvedValueOnce({
        hostname: 'crm.company.test',
        type: DomainMappingType.CUSTOM,
      });

    const result = await service(findFirst).resolve('alt.company.test');

    expect(result.redirect).toBeNull();
  });

  it('never resolves an ACTIVE but unverified CUSTOM mapping', async () => {
    const findFirst = jest.fn().mockImplementation(
      (query: {
        where?: {
          OR?: Array<{
            type?: DomainMappingType;
            verifiedAt?: { not: null };
          }>;
        };
      }) => {
        const customGuard = query.where?.OR?.find(
          (entry) => entry.type === DomainMappingType.CUSTOM,
        );
        return customGuard?.verifiedAt?.not === null ? null : baseMapping;
      },
    );

    await expect(
      service(findFirst).resolve('unverified.company.test'),
    ).rejects.toMatchObject({
      response: { code: 'HOSTED_APPLICATION_NOT_FOUND' },
    });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        // Jest asymmetric matchers are intentionally typed as `any`.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        where: expect.objectContaining({
          OR: [
            { type: DomainMappingType.PLATFORM },
            {
              type: DomainMappingType.CUSTOM,
              verifiedAt: { not: null },
            },
          ],
        }),
      }),
    );
  });
});
