import { ApplicationVisibility } from '@prisma/client';
import { PublicSitesService } from './public-sites.service';

describe('PublicSitesService', () => {
  const publishedRelease = {
    applicationId: 'application-id',
    visibility: ApplicationVisibility.PUBLIC,
    publishedVersion: 5,
    uiSnapshot: {
      formatVersion: 1,
      content: {
        id: 'application-id',
        name: 'Published hospital',
        slug: 'published-hospital',
        defaultLanguage: 'az',
        theme: {},
        panels: [],
        pages: [],
      },
    },
  };
  const findFirst = jest.fn();
  const findUnique = jest.fn();
  const queryRaw = jest.fn();
  const service = new PublicSitesService({
    $queryRaw: queryRaw,
    application: { findFirst },
    publishedVersion: { findUnique },
  } as never);

  beforeEach(() => {
    findFirst.mockReset();
    findUnique.mockReset();
    queryRaw.mockReset();
    queryRaw.mockResolvedValue([publishedRelease]);
    findUnique.mockResolvedValue({
      uiSnapshot: {
        formatVersion: 1,
        content: {
          id: 'application-id',
          name: 'Published hospital',
          slug: 'published-hospital',
          defaultLanguage: 'az',
          theme: {},
          panels: [],
          pages: [],
        },
      },
    });
  });

  it('resolves a globally unique published slug', async () => {
    await expect(
      service.resolve('az', 'Published-Hospital'),
    ).resolves.toMatchObject({
      data: {
        applicationId: 'application-id',
        name: 'Published hospital',
        slug: 'published-hospital',
        defaultLanguage: 'az',
        canonicalPath: '/sites/published-hospital',
      },
    });
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(findFirst).not.toHaveBeenCalled();
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('keeps the published slug active and hides a draft slug until republish', async () => {
    queryRaw.mockResolvedValueOnce([]);

    await expect(
      service.resolve('az', 'unpublished-draft-slug'),
    ).rejects.toMatchObject({
      response: { code: 'PUBLIC_SITE_NOT_FOUND' },
    });
    await expect(
      service.resolve('az', 'published-hospital'),
    ).resolves.toMatchObject({
      data: {
        applicationId: 'application-id',
        slug: 'published-hospital',
        canonicalPath: '/sites/published-hospital',
      },
    });
    expect(findFirst).not.toHaveBeenCalled();
  });

  it.each(['bad slug', '../secret', 'a.b'])(
    'rejects invalid slug %s',
    async (slug) => {
      await expect(service.resolve('az', slug)).rejects.toMatchObject({
        // Jest asymmetric matchers are intentionally typed as `any`.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        response: expect.objectContaining({ code: 'PUBLIC_SITE_NOT_FOUND' }),
      });
      expect(queryRaw).not.toHaveBeenCalled();
    },
  );

  it('resolves a legacy application id to its canonical slug', async () => {
    findFirst.mockResolvedValue({
      id: '077cd8c3-9e9e-4fa6-b90a-802092d42114',
      visibility: ApplicationVisibility.PUBLIC,
      publishedVersion: 5,
    });
    findUnique.mockResolvedValue({
      uiSnapshot: {
        formatVersion: 1,
        content: {
          id: '077cd8c3-9e9e-4fa6-b90a-802092d42114',
          name: 'SmartCare Hospital',
          slug: 'smartcare-hospital',
          defaultLanguage: 'az',
          theme: {},
          panels: [],
          pages: [],
        },
      },
    });

    await expect(
      service.resolveApplication('az', '077cd8c3-9e9e-4fa6-b90a-802092d42114'),
    ).resolves.toMatchObject({
      data: { canonicalPath: '/sites/smartcare-hospital' },
    });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        // Jest asymmetric matchers are intentionally typed as `any`.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        where: expect.objectContaining({
          id: '077cd8c3-9e9e-4fa6-b90a-802092d42114',
        }),
      }),
    );
  });

  it('fails closed when the active release metadata is malformed', async () => {
    queryRaw.mockResolvedValue([
      {
        applicationId: 'application-id',
        visibility: ApplicationVisibility.PUBLIC,
        publishedVersion: 5,
        uiSnapshot: {
          formatVersion: 1,
          content: { panels: [], pages: [] },
        },
      },
    ]);

    await expect(
      service.resolve('az', 'smartcare-hospital'),
    ).rejects.toMatchObject({
      response: { code: 'PUBLIC_SITE_NOT_FOUND' },
    });
  });

  it('fails closed when a legacy mutation created an ambiguous published slug', async () => {
    queryRaw.mockResolvedValue([
      publishedRelease,
      { ...publishedRelease, applicationId: 'another-application' },
    ]);

    await expect(
      service.resolve('az', 'published-hospital'),
    ).rejects.toMatchObject({
      response: { code: 'PUBLIC_SITE_NOT_FOUND' },
    });
  });
});
