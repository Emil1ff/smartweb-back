import {
  ApplicationAccessMode,
  ApplicationCapabilityStatus,
  ApplicationPanelMode,
  ApplicationPanelSurfaceType,
  ApplicationStatus,
  CapabilityAudienceScope,
  PlatformCapabilityPolicyStatus,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationRuntimePolicyService } from '@/modules/application-access/policies/application-runtime-policy.service';
import type { CapabilityDefinition } from '@/modules/capabilities/interfaces/capability-provider.interface';
import { CapabilityRegistryService } from '@/modules/capabilities/services/capability-registry.service';
import { CapabilityRuntimeService } from '@/modules/capabilities/services/capability-runtime.service';

describe('CapabilityRuntimeService manifest authorization', () => {
  const applicationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const doctorPanelId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const patientPanelId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const doctorRoleId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const patientRoleId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

  const actor: AuthenticatedUser = {
    id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
    email: 'doctor@example.com',
    username: 'doctor',
    isRoot: false,
    sessionId: '11111111-1111-4111-8111-111111111111',
    authenticatedAt: new Date('2026-07-30T00:00:00.000Z'),
    roles: [],
    permissions: [],
  };

  const definition: CapabilityDefinition = {
    key: 'communication.secure-chat',
    currentVersion: 1,
    category: 'COMMUNICATION',
    name: {
      az: 'Təhlükəsiz söhbət',
      en: 'Secure chat',
      ru: 'Безопасный чат',
    },
    description: { az: 'Söhbət', en: 'Chat', ru: 'Чат' },
    features: [],
    requirements: [],
    availability: 'AVAILABLE',
    installable: true,
    providerRegistered: true,
    platformEnabled: true,
    requiresRbac: true,
    panelBinding: 'REQUIRED',
    roleBinding: 'REQUIRED',
    configKeys: [],
    secretKeysForbidden: true,
  };

  const binding = (
    id: string,
    key: string,
    panelId: string,
    panelAudienceRoleId: string,
    capabilityRoleId: string,
    displayName: string | null = null,
  ) => ({
    id,
    applicationId,
    capabilityKey: key,
    manifestVersion: 1,
    displayName,
    status: ApplicationCapabilityStatus.ACTIVE,
    config: {},
    installedAt: new Date('2026-07-30T00:00:00.000Z'),
    panelBindings: [
      {
        panelId,
        panel: {
          id: panelId,
          isActive: true,
          surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
          audienceRoles: [{ roleId: panelAudienceRoleId }],
        },
      },
    ],
    roleBindings: [
      {
        roleId: capabilityRoleId,
        scope: CapabilityAudienceScope.ACCESS,
      },
    ],
  });

  const capabilities = [
    binding(
      'capability-doctor',
      'communication.secure-chat',
      doctorPanelId,
      doctorRoleId,
      doctorRoleId,
    ),
    binding(
      'capability-patient',
      'scheduling.appointments',
      patientPanelId,
      patientRoleId,
      patientRoleId,
      'Patient appointments',
    ),
    binding(
      'capability-doctor-other-panel',
      'analytics.reports-export',
      patientPanelId,
      doctorRoleId,
      doctorRoleId,
    ),
  ];

  const publishedVersion = {
    findUnique: jest.fn(),
  };
  const applicationCapability = {
    findMany: jest.fn(),
  };
  const platformCapabilityPolicy = {
    findMany: jest.fn(),
  };
  const prisma = {
    publishedVersion,
    applicationCapability,
    platformCapabilityPolicy,
  } as unknown as PrismaService;
  const resolveRuntimeScope = jest.fn();
  const runtimePolicy = {
    resolve: resolveRuntimeScope,
  } as unknown as ApplicationRuntimePolicyService;
  const providerManifest = jest.fn();
  const providerBootstrap = jest.fn();
  const registry = {
    definition: jest.fn(),
    present: jest.fn(),
    provider: jest.fn(),
  } as unknown as CapabilityRegistryService;

  let service: CapabilityRuntimeService;

  const scope = (isOwner: boolean, roleIds: string[]) => ({
    application: {
      id: applicationId,
      workspaceId: 'workspace-id',
      name: 'Hospital',
      slug: 'hospital',
      status: ApplicationStatus.ACTIVE,
      publishedVersion: 1,
      visibility: 'PRIVATE',
      accessMode: ApplicationAccessMode.RBAC,
      panelMode: ApplicationPanelMode.MULTIPLE,
      registrationMode: 'CLOSED',
    },
    membership: {
      id: 'membership-id',
      userId: actor.id,
      role: isOwner ? 'OWNER' : 'USER',
      status: 'ACTIVE',
      version: 1,
    },
    roles: [],
    roleIds,
    permissionCodes: [],
    recordScopes: {},
    isOwner,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    publishedVersion.findUnique.mockResolvedValue({
      capabilityManifest: {
        formatVersion: 1,
        capabilities: capabilities.map((capability) => ({
          id: capability.id,
          key: capability.capabilityKey,
          version: capability.manifestVersion,
          displayName: capability.displayName,
          config: capability.config,
          panelIds: capability.panelBindings.map(({ panelId }) => panelId),
          roleBindings: capability.roleBindings,
        })),
      },
      uiSnapshot: {
        formatVersion: 1,
        content: {
          pages: [],
          panels: capabilities.flatMap((capability) =>
            capability.panelBindings.map(({ panel }) => panel),
          ),
        },
      },
    });
    applicationCapability.findMany.mockResolvedValue(
      capabilities.map(({ id, capabilityKey }) => ({ id, capabilityKey })),
    );
    platformCapabilityPolicy.findMany.mockResolvedValue([]);
    (registry.definition as jest.Mock).mockImplementation((key: string) => ({
      ...definition,
      key,
    }));
    (registry.present as jest.Mock).mockImplementation(
      (item: CapabilityDefinition, lang: 'az' | 'en' | 'ru') => ({
        ...item,
        name: item.name[lang],
        description: item.description[lang],
        features: [],
        requirements: [],
      }),
    );
    providerManifest.mockImplementation(
      ({ installationId }: { installationId: string }) =>
        Promise.resolve({
          installationId,
          transport: 'socket.io',
        }),
    );
    providerBootstrap.mockImplementation(
      ({ installationId }: { installationId: string }) =>
        Promise.resolve({ installationId, ready: true }),
    );
    (registry.provider as jest.Mock).mockReturnValue({
      key: definition.key,
      version: 1,
      manifest: providerManifest,
      bootstrap: providerBootstrap,
    });
    service = new CapabilityRuntimeService(prisma, runtimePolicy, registry);
  });

  it('lets the owner see every active capability bound to an active dashboard panel', async () => {
    resolveRuntimeScope.mockResolvedValue(scope(true, []));

    const result = await service.manifest('az', actor, applicationId, {});

    expect(result.data).toMatchObject({
      total: 3,
      applicationId,
      panelId: null,
    });
    expect(result.data?.capabilities).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'capability-doctor',
          displayName: 'Təhlükəsiz söhbət',
        }),
        expect.objectContaining({
          id: 'capability-patient',
          displayName: 'Patient appointments',
        }),
      ]),
    );
    expect(resolveRuntimeScope).toHaveBeenCalledWith(actor, applicationId);
  });

  it('filters a member by both application-role and selected-panel bindings', async () => {
    resolveRuntimeScope.mockResolvedValue(scope(false, [doctorRoleId]));

    const result = await service.manifest('en', actor, applicationId, {
      panelId: doctorPanelId,
    });
    const items = result.data?.capabilities as Array<{
      id: string;
      key: string;
    }>;

    expect(items).toEqual([
      expect.objectContaining({
        id: 'capability-doctor',
        key: 'communication.secure-chat',
      }),
    ]);
    expect(result.data).toMatchObject({
      total: 1,
      panelId: doctorPanelId,
    });
    expect(providerManifest).toHaveBeenCalledTimes(1);
  });

  it('filters a globally disabled capability from every runtime manifest using database policy', async () => {
    resolveRuntimeScope.mockResolvedValue(scope(true, []));
    platformCapabilityPolicy.findMany.mockResolvedValue([
      { capabilityKey: 'communication.secure-chat' },
    ]);

    const result = await service.manifest('en', actor, applicationId, {});
    const items = result.data?.capabilities as Array<{ key: string }>;

    expect(items.map(({ key }) => key)).not.toContain(
      'communication.secure-chat',
    );
    expect(providerManifest).not.toHaveBeenCalledWith(
      expect.objectContaining({ installationId: 'capability-doctor' }),
    );
    expect(platformCapabilityPolicy.findMany).toHaveBeenCalledWith({
      where: { status: PlatformCapabilityPolicyStatus.DISABLED },
      select: { capabilityKey: true },
    });
  });

  it('blocks provider bootstrap when another instance disabled the capability', async () => {
    resolveRuntimeScope.mockResolvedValue(scope(true, []));
    platformCapabilityPolicy.findMany.mockResolvedValue([
      { capabilityKey: 'communication.secure-chat' },
    ]);

    await expect(
      service.bootstrap(
        'en',
        actor,
        applicationId,
        'communication.secure-chat',
        { panelId: doctorPanelId },
      ),
    ).rejects.toMatchObject({
      response: { code: 'APPLICATION_CAPABILITY_RUNTIME_NOT_FOUND' },
    });
    expect(providerBootstrap).not.toHaveBeenCalled();
  });

  it('immediately revokes a suspended installation without reading draft config or bindings', async () => {
    resolveRuntimeScope.mockResolvedValue(scope(true, []));
    applicationCapability.findMany.mockResolvedValue(
      capabilities
        .filter(({ id }) => id !== 'capability-doctor')
        .map(({ id, capabilityKey }) => ({ id, capabilityKey })),
    );

    await expect(
      service.bootstrap(
        'en',
        actor,
        applicationId,
        'communication.secure-chat',
        { panelId: doctorPanelId },
      ),
    ).rejects.toMatchObject({
      response: { code: 'APPLICATION_CAPABILITY_RUNTIME_NOT_FOUND' },
    });
    expect(providerBootstrap).not.toHaveBeenCalled();
    expect(applicationCapability.findMany).toHaveBeenCalledWith({
      where: {
        applicationId,
        status: ApplicationCapabilityStatus.ACTIVE,
      },
      select: { id: true, capabilityKey: true },
    });
  });

  it('rechecks authoritative policy on every requireActive call', async () => {
    resolveRuntimeScope.mockResolvedValue(scope(true, []));
    platformCapabilityPolicy.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ capabilityKey: 'communication.secure-chat' }]);

    await expect(
      service.requireActive(actor, applicationId, 'communication.secure-chat', {
        panelId: doctorPanelId,
      }),
    ).resolves.toMatchObject({ id: 'capability-doctor' });
    await expect(
      service.requireActive(actor, applicationId, 'communication.secure-chat', {
        panelId: doctorPanelId,
      }),
    ).rejects.toMatchObject({
      response: { code: 'APPLICATION_CAPABILITY_RUNTIME_NOT_FOUND' },
    });
    expect(platformCapabilityPolicy.findMany).toHaveBeenCalledTimes(2);
  });

  it('fails closed before invoking providers when authoritative policy cannot be read', async () => {
    resolveRuntimeScope.mockResolvedValue(scope(true, []));
    platformCapabilityPolicy.findMany.mockRejectedValue(
      new Error('database unavailable'),
    );

    await expect(
      service.manifest('en', actor, applicationId, {}),
    ).rejects.toThrow('database unavailable');
    expect(providerManifest).not.toHaveBeenCalled();
    expect(providerBootstrap).not.toHaveBeenCalled();
  });

  it('uses a caller-pinned release instead of mixing in a concurrent publish', async () => {
    const advancedScope = scope(true, []);
    advancedScope.application.publishedVersion = 2;
    resolveRuntimeScope.mockResolvedValue(advancedScope);
    const doctor = capabilities[0];

    const result = await service.resolveManifestData(
      'en',
      actor,
      applicationId,
      {},
      {
        version: 1,
        capabilities: [
          {
            id: doctor.id,
            key: doctor.capabilityKey,
            version: doctor.manifestVersion,
            displayName: doctor.displayName,
            config: { generation: 'release-1' },
            panelIds: doctor.panelBindings.map(({ panelId }) => panelId),
            roleBindings: doctor.roleBindings,
          },
        ],
        panels: doctor.panelBindings.map(({ panel }) => panel),
      } as never,
    );

    expect(publishedVersion.findUnique).not.toHaveBeenCalled();
    expect(result.capabilities).toEqual([
      expect.objectContaining({
        id: 'capability-doctor',
        key: 'communication.secure-chat',
      }),
    ]);
    expect(providerManifest).toHaveBeenCalledWith(
      expect.objectContaining({ config: { generation: 'release-1' } }),
    );
  });
});
