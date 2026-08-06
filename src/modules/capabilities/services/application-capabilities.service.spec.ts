import {
  ApplicationAccessMode,
  ApplicationCapabilityStatus,
  CapabilityAudienceScope,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationPolicyService } from '@/modules/applications/policies/application-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import type { CapabilityDefinition } from '@/modules/capabilities/interfaces/capability-provider.interface';
import { ApplicationCapabilitiesService } from '@/modules/capabilities/services/application-capabilities.service';
import { CapabilityEligibilityService } from '@/modules/capabilities/services/capability-eligibility.service';
import { CapabilityRegistryService } from '@/modules/capabilities/services/capability-registry.service';

describe('ApplicationCapabilitiesService lifecycle', () => {
  const applicationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const capabilityId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const panelId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const roleId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

  const actor: AuthenticatedUser = {
    id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    email: 'owner@example.com',
    username: 'owner',
    isRoot: false,
    sessionId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
    authenticatedAt: new Date('2026-07-30T00:00:00.000Z'),
    roles: [],
    permissions: [],
  };

  const availableDefinition: CapabilityDefinition = {
    key: 'communication.secure-chat',
    currentVersion: 1,
    category: 'COMMUNICATION',
    name: { az: 'Təhlükəsiz çat', en: 'Secure chat', ru: 'Безопасный чат' },
    description: { az: 'Çat', en: 'Chat', ru: 'Чат' },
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

  const baseCapability = {
    id: capabilityId,
    applicationId,
    capabilityKey: availableDefinition.key,
    manifestVersion: 1,
    displayName: null,
    status: ApplicationCapabilityStatus.DRAFT,
    config: {},
    version: 3,
    installedBy: actor.id,
    updatedBy: actor.id,
    installedAt: new Date('2026-07-30T00:00:00.000Z'),
    updatedAt: new Date('2026-07-30T00:00:00.000Z'),
    activatedAt: null,
    suspendedAt: null,
    uninstalledAt: null,
    uninstalledBy: null,
    statusReason: null,
    lastValidation: [],
    lastValidatedAt: new Date('2026-07-30T00:00:00.000Z'),
    lastValidationValid: true,
    panelBindings: [
      {
        applicationId,
        capabilityId,
        panelId,
        config: null,
        version: 1,
        assignedBy: actor.id,
        assignedAt: new Date('2026-07-30T00:00:00.000Z'),
        updatedAt: new Date('2026-07-30T00:00:00.000Z'),
        panel: {
          id: panelId,
          key: 'doctor',
          name: 'Doctor',
          slug: 'doctor',
          isActive: true,
          surfaceType: 'DASHBOARD',
        },
      },
    ],
    roleBindings: [
      {
        applicationId,
        capabilityId,
        roleId,
        scope: CapabilityAudienceScope.ACCESS,
        assignedBy: actor.id,
        assignedAt: new Date('2026-07-30T00:00:00.000Z'),
        role: {
          id: roleId,
          name: 'Doctor',
          normalizedName: 'doctor',
          isActive: true,
          isOwner: false,
          deletedAt: null,
        },
      },
    ],
  };

  const applicationCapability = {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  };
  const applicationCapabilityPanel = {
    createMany: jest.fn(),
    deleteMany: jest.fn(),
  };
  const applicationCapabilityRole = {
    createMany: jest.fn(),
    deleteMany: jest.fn(),
  };
  const queryRaw = jest.fn();
  const tx = {
    applicationCapability,
    applicationCapabilityPanel,
    applicationCapabilityRole,
    $queryRaw: queryRaw,
  };
  const transaction = jest.fn(
    async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
  );
  const prisma = {
    ...tx,
    $transaction: transaction,
  } as unknown as PrismaService;

  const policy = {
    require: jest.fn(),
  } as unknown as ApplicationPolicyService;
  const touchDraft = jest.fn();
  const audit = jest.fn();
  const event = jest.fn();
  const mutation = {
    touchDraft,
    audit,
    event,
  } as unknown as ApplicationMutationService;
  const registryDefinition = jest.fn();
  const registryPresent = jest.fn();
  const registryValidateConfig = jest.fn();
  const registry = {
    definition: registryDefinition,
    present: registryPresent,
    validateConfig: registryValidateConfig,
  } as unknown as CapabilityRegistryService;
  const evaluateEligibility = jest.fn();
  const eligibility = {
    evaluate: evaluateEligibility,
  } as unknown as CapabilityEligibilityService;

  let service: ApplicationCapabilitiesService;

  beforeEach(() => {
    jest.clearAllMocks();
    (policy.require as jest.Mock).mockResolvedValue({
      application: {
        id: applicationId,
        workspaceId: 'workspace-id',
        accessMode: ApplicationAccessMode.RBAC,
      },
    });
    registryDefinition.mockReturnValue(availableDefinition);
    registryPresent.mockReturnValue({
      ...availableDefinition,
      name: availableDefinition.name.en,
      description: availableDefinition.description.en,
      features: [],
      requirements: [],
    });
    registryValidateConfig.mockReturnValue([]);
    evaluateEligibility.mockResolvedValue({
      eligible: true,
      checks: [],
      requirements: {
        provider: true,
        configuration: true,
        panels: true,
        roles: true,
        dependencies: true,
      },
    });
    queryRaw.mockResolvedValue([
      {
        id: applicationId,
        workspaceId: 'workspace-id',
        accessMode: ApplicationAccessMode.RBAC,
      },
    ]);
    applicationCapability.findUnique.mockResolvedValue(null);
    applicationCapability.findFirst.mockResolvedValue(baseCapability);
    applicationCapability.updateMany.mockResolvedValue({ count: 1 });
    applicationCapabilityPanel.deleteMany.mockResolvedValue({ count: 1 });
    applicationCapabilityRole.deleteMany.mockResolvedValue({ count: 1 });
    touchDraft.mockResolvedValue(undefined);
    audit.mockResolvedValue(undefined);
    event.mockResolvedValue(undefined);
    service = new ApplicationCapabilitiesService(
      prisma,
      policy,
      mutation,
      registry,
      eligibility,
    );
  });

  it('rejects a PLANNED capability before starting a write transaction', async () => {
    const honestRegistry = new CapabilityRegistryService({
      platformCapabilityPolicy: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    } as never);
    service = new ApplicationCapabilitiesService(
      prisma,
      policy,
      mutation,
      honestRegistry,
      eligibility,
    );

    await expect(
      service.install('en', actor, applicationId, {
        capabilityKey: 'communication.video-calls',
        panelIds: [panelId],
        roleBindings: [{ roleId, scope: CapabilityAudienceScope.ACCESS }],
      }),
    ).rejects.toMatchObject({
      response: { code: 'CAPABILITY_NOT_INSTALLABLE' },
    });
    expect(transaction).not.toHaveBeenCalled();
    expect(applicationCapability.create).not.toHaveBeenCalled();
  });

  it('rejects cross-application and duplicate bindings before persistence', async () => {
    evaluateEligibility.mockResolvedValue({
      eligible: false,
      checks: [
        {
          code: 'CAPABILITY_PANEL_BINDING_INVALID',
          path: 'panelIds',
          message: 'Foreign panel.',
        },
        {
          code: 'CAPABILITY_ROLE_BINDING_DUPLICATE',
          path: 'roleBindings',
          message: 'Duplicate role binding.',
        },
      ],
      requirements: {
        provider: true,
        configuration: true,
        panels: false,
        roles: false,
        dependencies: true,
      },
    });

    await expect(
      service.install('en', actor, applicationId, {
        capabilityKey: availableDefinition.key,
        panelIds: [panelId],
        roleBindings: [
          { roleId, scope: CapabilityAudienceScope.ACCESS },
          { roleId, scope: CapabilityAudienceScope.ACCESS },
        ],
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'CAPABILITY_BINDINGS_INVALID',
      },
    });
    expect(applicationCapability.create).not.toHaveBeenCalled();
    expect(applicationCapabilityPanel.createMany).not.toHaveBeenCalled();
    expect(applicationCapabilityRole.createMany).not.toHaveBeenCalled();
    expect(touchDraft).not.toHaveBeenCalled();
  });

  it('rejects activation when the locked installation is not eligible', async () => {
    evaluateEligibility.mockResolvedValue({
      eligible: false,
      checks: [
        {
          code: 'CAPABILITY_ACCESS_ROLE_REQUIRED',
          path: 'roleBindings',
          message: 'ACCESS role is required.',
        },
      ],
      requirements: {
        provider: true,
        configuration: true,
        panels: true,
        roles: false,
        dependencies: true,
      },
    });

    await expect(
      service.activate('en', actor, applicationId, capabilityId, {
        version: 3,
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'CAPABILITY_NOT_ELIGIBLE',
        errors: [
          expect.objectContaining({ code: 'CAPABILITY_ACCESS_ROLE_REQUIRED' }),
        ],
      },
    });
    expect(applicationCapability.updateMany).not.toHaveBeenCalled();
    expect(touchDraft).not.toHaveBeenCalled();
  });

  it('fails closed on an optimistic version mismatch before updating', async () => {
    await expect(
      service.update('en', actor, applicationId, capabilityId, {
        displayName: 'Updated chat',
        version: 2,
      }),
    ).rejects.toMatchObject({
      response: { code: 'CAPABILITY_VERSION_CONFLICT' },
    });
    expect(applicationCapability.updateMany).not.toHaveBeenCalled();
    expect(registryValidateConfig).not.toHaveBeenCalled();
  });

  it('uses the preview impact token and explicit confirmation for uninstall', async () => {
    const preview = await service.uninstallPreview(
      'en',
      actor,
      applicationId,
      capabilityId,
      { version: 3 },
    );
    const impactToken = preview.data?.impactToken;
    expect(impactToken).toEqual(expect.any(String));
    expect(preview.data).toMatchObject({
      requiredConfirmation: 'UNINSTALL',
      impact: {
        capabilityId,
        panelBindingsRemoved: 1,
        roleBindingsRemoved: 1,
        immediateRuntimeRevocation: true,
      },
    });

    await expect(
      service.uninstall('en', actor, applicationId, capabilityId, {
        version: 3,
        impactToken: 'stale-token',
        confirmation: 'UNINSTALL',
      }),
    ).rejects.toMatchObject({
      response: { code: 'CAPABILITY_UNINSTALL_IMPACT_CHANGED' },
    });
    expect(applicationCapabilityPanel.deleteMany).not.toHaveBeenCalled();

    await expect(
      service.uninstall('en', actor, applicationId, capabilityId, {
        version: 3,
        impactToken: String(impactToken),
        confirmation: 'UNINSTALL',
      }),
    ).resolves.toMatchObject({
      success: true,
      data: {
        id: capabilityId,
        status: ApplicationCapabilityStatus.UNINSTALLED,
      },
    });
    expect(applicationCapabilityPanel.deleteMany).toHaveBeenCalledWith({
      where: { capabilityId },
    });
    expect(applicationCapabilityRole.deleteMany).toHaveBeenCalledWith({
      where: { capabilityId },
    });
    expect(applicationCapability.updateMany).toHaveBeenCalledTimes(1);
  });
});
