import { ApplicationStatus, ApplicationVisibility } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { LandingRuntimePresenter } from '@/modules/publishing/services/landing-runtime.presenter';
import { LandingRuntimeService } from '@/modules/publishing/services/landing-runtime.service';

describe('LandingRuntimeService access', () => {
  const actor = {
    id: 'actor-id',
    isRoot: false,
  } as AuthenticatedUser;
  const prisma = {
    application: {
      findFirst: jest.fn(),
    },
    publishedVersion: {
      findUnique: jest.fn(),
    },
  };
  const presenter = {
    bootstrap: jest.fn().mockReturnValue({ landing: {}, pages: [] }),
    page: jest.fn().mockReturnValue({ landing: {}, page: {} }),
  };
  const service = new LandingRuntimeService(
    prisma as unknown as PrismaService,
    presenter as unknown as LandingRuntimePresenter,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.publishedVersion.findUnique.mockResolvedValue({
      snapshot: {
        id: 'application-id',
        landingSite: {
          enabled: true,
          visibility: ApplicationVisibility.PUBLIC,
        },
      },
      version: 3,
    });
  });

  it('allows anonymous access to an enabled PUBLIC landing', async () => {
    prisma.application.findFirst.mockResolvedValue(application([]));

    await service.bootstrap('az', undefined, 'application-id');

    expect(presenter.bootstrap).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'application-id' }),
      {
        requireEnabled: true,
        publishedVersion: 3,
        visibility: ApplicationVisibility.PUBLIC,
      },
    );
  });

  it('hides a PRIVATE landing from anonymous visitors', async () => {
    prisma.application.findFirst.mockResolvedValue(application([]));
    prisma.publishedVersion.findUnique.mockResolvedValue({
      snapshot: {
        id: 'application-id',
        landingSite: {
          enabled: true,
          visibility: ApplicationVisibility.PRIVATE,
        },
      },
      version: 3,
    });

    await expect(
      service.bootstrap('az', undefined, 'application-id'),
    ).rejects.toMatchObject({
      response: { code: 'LANDING_RUNTIME_NOT_FOUND' },
    });
    expect(presenter.bootstrap).not.toHaveBeenCalled();
  });

  it('allows an active member to open a PRIVATE landing', async () => {
    prisma.application.findFirst.mockResolvedValue(
      application([{ id: 'membership-id' }]),
    );
    prisma.publishedVersion.findUnique.mockResolvedValue({
      snapshot: {
        id: 'application-id',
        landingSite: {
          enabled: true,
          visibility: ApplicationVisibility.PRIVATE,
        },
      },
      version: 3,
    });

    await service.page('az', actor, 'application-id', 'home');

    expect(presenter.page).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'application-id' }),
      'home',
      expect.objectContaining({
        requireEnabled: true,
        visibility: ApplicationVisibility.PRIVATE,
      }),
    );
  });

  it('allows a platform Root to open a PRIVATE landing without membership', async () => {
    prisma.application.findFirst.mockResolvedValue(application([]));
    prisma.publishedVersion.findUnique.mockResolvedValue({
      snapshot: {
        id: 'application-id',
        landingSite: {
          enabled: true,
          visibility: ApplicationVisibility.PRIVATE,
        },
      },
      version: 3,
    });

    await service.bootstrap('az', { ...actor, isRoot: true }, 'application-id');

    expect(presenter.bootstrap).toHaveBeenCalled();
  });

  it('treats an unknown published visibility as PRIVATE and normalizes it', async () => {
    prisma.application.findFirst.mockResolvedValue(application([]));
    prisma.publishedVersion.findUnique.mockResolvedValue({
      snapshot: {
        id: 'application-id',
        landingSite: {
          enabled: true,
          visibility: 'INVALID',
        },
      },
      version: 3,
    });

    await expect(
      service.bootstrap('az', undefined, 'application-id'),
    ).rejects.toMatchObject({
      response: { code: 'LANDING_RUNTIME_NOT_FOUND' },
    });

    prisma.application.findFirst.mockResolvedValue(
      application([{ id: 'membership-id' }]),
    );
    await service.bootstrap('az', actor, 'application-id');
    expect(presenter.bootstrap).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'application-id' }),
      expect.objectContaining({
        visibility: ApplicationVisibility.PRIVATE,
      }),
    );
  });

  function application(memberships: Array<{ id: string }>) {
    return {
      status: ApplicationStatus.ACTIVE,
      publishedVersion: 3,
      memberships,
    };
  }
});
