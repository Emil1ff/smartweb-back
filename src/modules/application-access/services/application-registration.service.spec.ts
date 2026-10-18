import { ApplicationRegistrationMode } from '@prisma/client';
import { ApplicationRegistrationService } from '@/modules/application-access/services/application-registration.service';

describe('ApplicationRegistrationService public metadata', () => {
  const findFirst = jest.fn();
  const findUnique = jest.fn();
  const service = new ApplicationRegistrationService(
    {
      application: { findFirst },
      publishedVersion: { findUnique },
    } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    findFirst.mockResolvedValue({
      id: 'application-id',
      publishedVersion: 4,
      registrationMode: ApplicationRegistrationMode.PUBLIC,
      registrationRoleId: 'registration-role-id',
    });
    findUnique.mockResolvedValue({
      uiSnapshot: {
        formatVersion: 1,
        content: {
          id: 'application-id',
          name: 'Published clinic',
          slug: 'published-clinic',
          defaultLanguage: 'az',
          theme: {},
          panels: [],
          pages: [],
        },
      },
    });
  });

  it('returns release metadata while keeping live registration authority', async () => {
    await expect(service.info('az', 'application-id')).resolves.toMatchObject({
      data: {
        application: {
          id: 'application-id',
          name: 'Published clinic',
          slug: 'published-clinic',
          defaultLanguage: 'az',
          registrationMode: ApplicationRegistrationMode.PUBLIC,
          audienceRoleId: 'registration-role-id',
        },
      },
    });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        select: {
          id: true,
          publishedVersion: true,
          registrationMode: true,
          registrationRoleId: true,
        },
      }),
    );
    expect(findUnique).toHaveBeenCalledWith({
      where: {
        applicationId_version: {
          applicationId: 'application-id',
          version: 4,
        },
      },
      select: { uiSnapshot: true },
    });
  });

  it('does not fall back to live metadata when the release is malformed', async () => {
    findUnique.mockResolvedValue({
      uiSnapshot: {
        formatVersion: 1,
        content: { panels: [], pages: [] },
      },
    });

    await expect(service.info('az', 'application-id')).rejects.toMatchObject({
      response: { code: 'APPLICATION_PUBLIC_REGISTRATION_UNAVAILABLE' },
    });
  });
});
