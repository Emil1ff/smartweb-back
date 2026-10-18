import {
  ApplicationAccessMode,
  ApplicationPanelMode,
  ApplicationPanelSurfaceType,
  ApplicationRegistrationMode,
  ApplicationStatus,
  ApplicationVisibility,
  BuilderPageStatus,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import { ApplicationRuntimePolicyService } from '@/modules/application-access/policies/application-runtime-policy.service';
import { ApplicationUiPolicyService } from '@/modules/application-access/policies/application-ui-policy.service';
import { CapabilityRuntimeService } from '@/modules/capabilities/services/capability-runtime.service';
import { ApplicationRuntimeService } from '@/modules/publishing/services/application-runtime.service';
import type { PublishingSnapshot } from '@/modules/publishing/services/publishing-compiler.service';

function release(snapshot: PublishingSnapshot, version: number) {
  const { models, relations, capabilities = [], ...content } = snapshot;
  return {
    version,
    uiSnapshot: { formatVersion: 1, content },
    schemaSnapshot: { formatVersion: 1, models, relations },
    capabilityManifest: { formatVersion: 1, capabilities },
  };
}

describe('ApplicationRuntimeService live access metadata', () => {
  it('returns live access settings while keeping published content metadata', async () => {
    const snapshot = {
      id: 'application-id',
      name: 'Published name',
      slug: 'published-name',
      type: 'DASHBOARD',
      visibility: ApplicationVisibility.PUBLIC,
      accessMode: ApplicationAccessMode.RBAC,
      panelMode: ApplicationPanelMode.MULTIPLE,
      registrationMode: ApplicationRegistrationMode.CLOSED,
      defaultLanguage: 'az',
      theme: { accent: 'blue' },
      panels: [],
      pages: [],
      models: [],
      relations: [],
    } as unknown as PublishingSnapshot;
    const prisma = {
      publishedVersion: {
        findUnique: jest.fn().mockResolvedValue(release(snapshot, 8)),
      },
    } as unknown as PrismaService;
    const runtimePolicy = {
      resolve: jest.fn().mockResolvedValue({
        application: {
          id: 'application-id',
          workspaceId: 'workspace-id',
          name: 'Live name',
          slug: 'live-name',
          status: ApplicationStatus.ACTIVE,
          publishedVersion: 8,
          visibility: ApplicationVisibility.PRIVATE,
          accessMode: ApplicationAccessMode.SIMPLE,
          panelMode: ApplicationPanelMode.SINGLE,
          registrationMode: ApplicationRegistrationMode.PUBLIC,
        },
        membership: undefined,
        roles: [],
        roleIds: [],
        permissionCodes: [],
        recordScopes: {},
        isOwner: true,
      }),
    } as unknown as ApplicationRuntimePolicyService;
    const uiPolicy = {
      allows: jest.fn().mockReturnValue(true),
    } as unknown as ApplicationUiPolicyService;
    const capabilityRuntime = {
      resolveManifestData: jest.fn(),
    } as unknown as CapabilityRuntimeService;
    const service = new ApplicationRuntimeService(
      prisma,
      runtimePolicy,
      uiPolicy,
      capabilityRuntime,
    );

    const response = await service.bootstrap('az', undefined, 'application-id');
    const data = response.data as {
      application: {
        name: string;
        visibility: ApplicationVisibility;
        accessMode: ApplicationAccessMode;
        panelMode: ApplicationPanelMode;
        registrationMode: ApplicationRegistrationMode;
      };
    };

    expect(data.application).toMatchObject({
      name: 'Published name',
      visibility: ApplicationVisibility.PRIVATE,
      accessMode: ApplicationAccessMode.SIMPLE,
      panelMode: ApplicationPanelMode.SINGLE,
      registrationMode: ApplicationRegistrationMode.PUBLIC,
    });
  });

  it('does not expose a landing panel through dashboard bootstrap', async () => {
    const snapshot = {
      id: 'application-id',
      name: 'Published name',
      slug: 'published-name',
      type: 'DASHBOARD',
      defaultLanguage: 'az',
      theme: {},
      panels: [
        {
          id: 'dashboard-panel',
          surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
          isActive: true,
          slug: 'admin',
          audienceRoles: [],
          accessPolicy: null,
        },
        {
          id: 'landing-panel',
          surfaceType: ApplicationPanelSurfaceType.LANDING,
          isActive: true,
          slug: 'landing',
          audienceRoles: [],
          accessPolicy: null,
        },
      ],
      pages: [
        {
          id: 'dashboard-home',
          panelId: 'dashboard-panel',
          slug: 'home',
          status: BuilderPageStatus.ACTIVE,
          accessPolicy: null,
          components: [],
        },
        {
          id: 'dashboard-hidden',
          panelId: 'dashboard-panel',
          slug: 'hidden',
          status: BuilderPageStatus.HIDDEN,
          accessPolicy: null,
          components: [],
        },
        {
          id: 'landing-home',
          panelId: 'landing-panel',
          slug: 'home',
          status: BuilderPageStatus.ACTIVE,
          accessPolicy: null,
          components: [],
        },
      ],
      models: [],
      relations: [],
    } as unknown as PublishingSnapshot;
    const prisma = {
      publishedVersion: {
        findUnique: jest.fn().mockResolvedValue(release(snapshot, 1)),
      },
    } as unknown as PrismaService;
    const runtimePolicy = {
      resolve: jest.fn().mockResolvedValue({
        application: {
          status: ApplicationStatus.ACTIVE,
          publishedVersion: 1,
          visibility: ApplicationVisibility.PUBLIC,
          accessMode: ApplicationAccessMode.SIMPLE,
          panelMode: ApplicationPanelMode.SINGLE,
          registrationMode: ApplicationRegistrationMode.CLOSED,
        },
        membership: undefined,
        roles: [],
        roleIds: [],
        permissionCodes: [],
        recordScopes: {},
        isOwner: false,
      }),
    } as unknown as ApplicationRuntimePolicyService;
    const uiPolicy = {
      allows: jest.fn().mockReturnValue(true),
    } as unknown as ApplicationUiPolicyService;
    const capabilityRuntime = {
      resolveManifestData: jest.fn(),
    } as unknown as CapabilityRuntimeService;
    const service = new ApplicationRuntimeService(
      prisma,
      runtimePolicy,
      uiPolicy,
      capabilityRuntime,
    );

    const response = await service.bootstrap('az', undefined, 'application-id');
    const data = response.data as { panels: Array<{ id: string }> };

    expect(data.panels.map(({ id }) => id)).toEqual(['dashboard-panel']);
    expect(
      (
        data.panels[0] as unknown as {
          pages: Array<{ slug: string }>;
        }
      ).pages.map(({ slug }) => slug),
    ).toEqual(['home']);
    await expect(
      service.page('az', undefined, 'application-id', 'landing', 'home'),
    ).rejects.toMatchObject({
      response: { code: 'APPLICATION_RUNTIME_PAGE_NOT_FOUND' },
    });
    await expect(
      service.page('az', undefined, 'application-id', 'admin', 'hidden'),
    ).resolves.toMatchObject({
      data: { page: { slug: 'hidden' } },
    });
  });

  it('pins capability resolution to the same release when publish advances concurrently', async () => {
    const releasedCapability = {
      id: 'released-capability',
      key: 'analytics.reports-export',
      version: 1,
      displayName: 'Published reports',
      config: { generation: 'release-8' },
      panelIds: [],
      roleBindings: [],
    };
    const snapshot = {
      id: 'application-id',
      name: 'Published name',
      slug: 'published-name',
      type: 'DASHBOARD',
      defaultLanguage: 'az',
      theme: {},
      panels: [],
      pages: [],
      models: [],
      relations: [],
      capabilities: [releasedCapability],
    } as unknown as PublishingSnapshot;
    const scope = {
      application: {
        status: ApplicationStatus.ACTIVE,
        publishedVersion: 8,
        visibility: ApplicationVisibility.PUBLIC,
        accessMode: ApplicationAccessMode.SIMPLE,
        panelMode: ApplicationPanelMode.SINGLE,
        registrationMode: ApplicationRegistrationMode.CLOSED,
      },
      membership: undefined,
      roles: [],
      roleIds: [],
      permissionCodes: [],
      recordScopes: {},
      isOwner: true,
    };
    const published = release(snapshot, 8);
    const findUnique = jest.fn().mockImplementation(() => {
      scope.application.publishedVersion = 9;
      return Promise.resolve(published);
    });
    const capabilityRuntime = {
      resolveManifestData: jest.fn().mockResolvedValue({
        capabilities: [],
        total: 0,
        applicationId: 'application-id',
        panelId: null,
      }),
    };
    const service = new ApplicationRuntimeService(
      { publishedVersion: { findUnique } } as never,
      { resolve: jest.fn().mockResolvedValue(scope) } as never,
      { allows: jest.fn().mockReturnValue(true) } as never,
      capabilityRuntime as never,
    );

    await service.bootstrap(
      'az',
      { id: 'actor-id' } as never,
      'application-id',
    );

    expect(findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          applicationId_version: {
            applicationId: 'application-id',
            version: 8,
          },
        },
      }),
    );
    expect(capabilityRuntime.resolveManifestData).toHaveBeenCalledWith(
      'az',
      { id: 'actor-id' },
      'application-id',
      {},
      {
        version: 8,
        capabilities: [releasedCapability],
        panels: [],
      },
    );
  });
});
