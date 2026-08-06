import {
  ApplicationAccessMode,
  ApplicationPanelSurfaceType,
  CapabilityAudienceScope,
} from '@prisma/client';
import {
  type CapabilityEligibilityCandidate,
  CapabilityEligibilityService,
} from '@/modules/capabilities/services/capability-eligibility.service';
import { CapabilityRegistryService } from '@/modules/capabilities/services/capability-registry.service';

describe('CapabilityEligibilityService', () => {
  const applicationPanelCount = jest.fn();
  const applicationRoleCount = jest.fn();
  const applicationCapabilityCount = jest.fn();
  const db = {
    applicationPanel: { count: applicationPanelCount },
    applicationRole: { count: applicationRoleCount },
    applicationCapability: { count: applicationCapabilityCount },
  } as unknown as Parameters<CapabilityEligibilityService['evaluate']>[0];

  let service: CapabilityEligibilityService;

  const candidate = (
    overrides: Partial<CapabilityEligibilityCandidate> = {},
  ): CapabilityEligibilityCandidate => ({
    applicationId: 'application-id',
    accessMode: ApplicationAccessMode.RBAC,
    capabilityKey: 'communication.video-calls',
    manifestVersion: 1,
    config: {},
    panelIds: [],
    roleBindings: [],
    ...overrides,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    applicationPanelCount.mockResolvedValue(1);
    applicationRoleCount.mockResolvedValue(1);
    applicationCapabilityCount.mockResolvedValue(0);
    service = new CapabilityEligibilityService(
      new CapabilityRegistryService({
        platformCapabilityPolicy: {
          findMany: jest.fn().mockResolvedValue([]),
        },
      } as never),
    );
  });

  it('reports missing panel, ACCESS role and required RBAC mode independently', async () => {
    const result = await service.evaluate(
      db,
      candidate({ accessMode: ApplicationAccessMode.SIMPLE }),
    );

    expect(result.eligible).toBe(false);
    expect(result.checks.map(({ code }) => code)).toEqual(
      expect.arrayContaining([
        'CAPABILITY_PROVIDER_UNAVAILABLE',
        'CAPABILITY_PANEL_BINDING_REQUIRED',
        'CAPABILITY_REQUIRES_RBAC',
        'CAPABILITY_ACCESS_ROLE_REQUIRED',
      ]),
    );
    expect(result.requirements).toMatchObject({
      provider: false,
      configuration: true,
      panels: false,
      roles: false,
      dependencies: true,
    });
    expect(applicationPanelCount).not.toHaveBeenCalled();
    expect(applicationRoleCount).not.toHaveBeenCalled();
  });

  it('diagnoses duplicate and foreign/inactive panel and role bindings', async () => {
    applicationPanelCount.mockResolvedValue(0);
    applicationRoleCount.mockResolvedValue(0);
    const panelId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const roleId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

    const result = await service.evaluate(
      db,
      candidate({
        panelIds: [panelId, panelId],
        roleBindings: [
          { roleId, scope: CapabilityAudienceScope.ACCESS },
          { roleId, scope: CapabilityAudienceScope.ACCESS },
        ],
      }),
    );

    expect(result.checks.map(({ code }) => code)).toEqual(
      expect.arrayContaining([
        'CAPABILITY_PANEL_BINDING_DUPLICATE',
        'CAPABILITY_PANEL_BINDING_INVALID',
        'CAPABILITY_ROLE_BINDING_DUPLICATE',
        'CAPABILITY_ROLE_BINDING_INVALID',
      ]),
    );
    expect(result.requirements.panels).toBe(false);
    expect(result.requirements.roles).toBe(false);
    expect(applicationPanelCount).toHaveBeenCalledWith({
      where: {
        applicationId: 'application-id',
        id: { in: [panelId] },
        surfaceType: ApplicationPanelSurfaceType.DASHBOARD,
        isActive: true,
      },
    });
    expect(applicationRoleCount).toHaveBeenCalledWith({
      where: {
        applicationId: 'application-id',
        id: { in: [roleId] },
        isActive: true,
        isOwner: false,
        deletedAt: null,
      },
    });
  });

  it('keeps panel and role requirements valid when all bindings belong to the application', async () => {
    const panelId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const roleId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

    const result = await service.evaluate(
      db,
      candidate({
        panelIds: [panelId],
        roleBindings: [{ roleId, scope: CapabilityAudienceScope.ACCESS }],
      }),
    );

    expect(result.eligible).toBe(false);
    expect(result.checks).toEqual([
      expect.objectContaining({ code: 'CAPABILITY_PROVIDER_UNAVAILABLE' }),
    ]);
    expect(result.requirements).toEqual({
      provider: false,
      configuration: true,
      panels: true,
      roles: true,
      dependencies: true,
    });
  });
});
