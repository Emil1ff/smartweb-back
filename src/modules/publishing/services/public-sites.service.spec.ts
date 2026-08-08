import { ApplicationStatus, ApplicationVisibility } from '@prisma/client';
import { PublicSitesService } from './public-sites.service';

describe('PublicSitesService', () => {
  const findFirst = jest.fn();
  const service = new PublicSitesService({
    application: { findFirst },
  } as never);

  beforeEach(() => findFirst.mockReset());

  it('resolves a globally unique published slug', async () => {
    findFirst.mockResolvedValue({
      id: 'application-id',
      name: 'SmartCare Hospital',
      slug: 'smartcare-hospital',
      visibility: ApplicationVisibility.PUBLIC,
      defaultLanguage: 'az',
      publishedVersion: 5,
    });

    await expect(service.resolve('az', 'SmartCare-Hospital')).resolves.toMatchObject({
      data: {
        applicationId: 'application-id',
        slug: 'smartcare-hospital',
        canonicalPath: '/sites/smartcare-hospital',
      },
    });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          slug: 'smartcare-hospital',
          status: ApplicationStatus.ACTIVE,
          publishedVersion: { gt: 0 },
        }),
      }),
    );
  });

  it.each(['bad slug', '../secret', 'a.b'])('rejects invalid slug %s', async (slug) => {
    await expect(service.resolve('az', slug)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PUBLIC_SITE_NOT_FOUND' }),
    });
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('resolves a legacy application id to its canonical slug', async () => {
    findFirst.mockResolvedValue({
      id: '077cd8c3-9e9e-4fa6-b90a-802092d42114',
      name: 'SmartCare Hospital',
      slug: 'smartcare-hospital',
      visibility: ApplicationVisibility.PUBLIC,
      defaultLanguage: 'az',
      publishedVersion: 5,
    });

    await expect(
      service.resolveApplication(
        'az',
        '077cd8c3-9e9e-4fa6-b90a-802092d42114',
      ),
    ).resolves.toMatchObject({
      data: { canonicalPath: '/sites/smartcare-hospital' },
    });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: '077cd8c3-9e9e-4fa6-b90a-802092d42114',
        }),
      }),
    );
  });
});
