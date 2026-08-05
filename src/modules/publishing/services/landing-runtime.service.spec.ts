import { ApplicationStatus, ApplicationVisibility } from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { LandingRuntimePresenter } from '@/modules/publishing/services/landing-runtime.presenter';
import { LandingRuntimeService } from '@/modules/publishing/services/landing-runtime.service';
import {
  PublicLandingActionType,
  PublicLandingEventType,
} from '@/modules/publishing/dto/landing-analytics.dto';

describe('LandingRuntimeService access', () => {
  const landingSubmissionCreate: jest.MockedFunction<
    (input: {
      data: Record<string, unknown>;
      select: Record<string, boolean>;
    }) => Promise<{
      id: string;
      status: string;
      version: number;
      createdAt: Date;
    }>
  > = jest.fn();
  const landingMetricUpsert: jest.MockedFunction<
    (input: {
      where: Record<string, unknown>;
      create: Record<string, unknown>;
      update: Record<string, unknown>;
    }) => Promise<Record<string, unknown>>
  > = jest.fn();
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
    landingSubmission: {
      create: landingSubmissionCreate,
    },
    landingMetricDaily: {
      upsert: landingMetricUpsert,
    },
    $transaction: jest.fn(),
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
    prisma.$transaction.mockImplementation(
      (callback: (client: typeof prisma) => unknown) => callback(prisma),
    );
    landingMetricUpsert.mockResolvedValue({});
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

  it('stores only fields declared by a published contact component', async () => {
    prisma.application.findFirst.mockResolvedValue(application([]));
    prisma.publishedVersion.findUnique.mockResolvedValue({
      snapshot: {
        id: 'application-id',
        landingSite: {
          id: 'landing-id',
          panelId: 'landing-panel',
          enabled: true,
          visibility: ApplicationVisibility.PUBLIC,
        },
        pages: [
          {
            key: 'landing-home',
            slug: 'home',
            panelId: 'landing-panel',
            deletedAt: null,
            components: [
              {
                key: 'contact',
                type: 'CONTACT_FORM',
                deletedAt: null,
                config: {
                  fields: [
                    { key: 'email', type: 'EMAIL', required: true },
                    { key: 'message', type: 'TEXTAREA', required: true },
                  ],
                },
              },
            ],
          },
        ],
      },
      version: 3,
    });
    landingSubmissionCreate.mockResolvedValue({
      id: 'submission-id',
      status: 'NEW',
      version: 1,
      createdAt: new Date('2026-08-02T00:00:00.000Z'),
    });

    await expect(
      service.submit('az', undefined, 'application-id', 'home', {
        componentKey: 'contact',
        values: { email: 'visitor@example.com', message: ' Hello ' },
      }),
    ).resolves.toMatchObject({ success: true, data: { accepted: true } });
    expect(landingSubmissionCreate).toHaveBeenCalledTimes(1);
    expect(landingMetricUpsert.mock.calls[0]?.[0].create).toMatchObject({
      type: 'FORM_SUBMISSION',
      pageKey: 'landing-home',
      componentKey: 'contact',
    });
    expect(landingSubmissionCreate.mock.calls[0]?.[0].data).toMatchObject({
      applicationId: 'application-id',
      landingSiteId: 'landing-id',
      values: { email: 'visitor@example.com', message: 'Hello' },
    });
  });

  it('records page views without visitor-identifying data', async () => {
    prisma.application.findFirst.mockResolvedValue(application([]));
    prisma.publishedVersion.findUnique.mockResolvedValue({
      snapshot: publishedLanding(),
      version: 3,
    });

    await service.track('az', undefined, 'application-id', 'home', {
      eventType: PublicLandingEventType.PAGE_VIEW,
    });

    expect(landingMetricUpsert.mock.calls[0]?.[0].create).toMatchObject({
      applicationId: 'application-id',
      pageKey: 'landing-home',
      componentKey: '',
      actionType: '',
      type: 'PAGE_VIEW',
      count: 1,
    });
  });

  it('rejects CTA events not present in the published component', async () => {
    prisma.application.findFirst.mockResolvedValue(application([]));
    prisma.publishedVersion.findUnique.mockResolvedValue({
      snapshot: publishedLanding(),
      version: 3,
    });

    await expect(
      service.track('az', undefined, 'application-id', 'home', {
        eventType: PublicLandingEventType.CTA_CLICK,
        componentKey: 'hero',
        actionType: PublicLandingActionType.AUTH_REGISTER,
      }),
    ).rejects.toMatchObject({ response: { code: 'LANDING_EVENT_INVALID' } });
    expect(landingMetricUpsert).not.toHaveBeenCalled();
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

  function publishedLanding() {
    return {
      id: 'application-id',
      landingSite: {
        id: 'landing-id',
        panelId: 'landing-panel',
        enabled: true,
        visibility: ApplicationVisibility.PUBLIC,
      },
      pages: [
        {
          key: 'landing-home',
          slug: 'home',
          panelId: 'landing-panel',
          deletedAt: null,
          components: [
            {
              key: 'hero',
              type: 'HERO',
              deletedAt: null,
              config: {
                primaryAction: {
                  type: PublicLandingActionType.AUTH_LOGIN,
                  label: 'Login',
                },
              },
            },
          ],
        },
      ],
    };
  }
});
