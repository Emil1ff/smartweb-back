import {
  ApplicationAccessMode,
  ApplicationPanelMode,
  PanelLayoutType,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';
import { ApplicationPolicyService } from '@/modules/applications/policies/application-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import { PanelsService } from '@/modules/applications/services/panels.service';

describe('PanelsService audience roles', () => {
  const applicationRole = {
    findMany: jest.fn(),
  };
  const applicationPanel = {
    findFirst: jest.fn(),
    count: jest.fn(),
    updateMany: jest.fn(),
    findUniqueOrThrow: jest.fn(),
  };
  const applicationCapabilityPanel = {
    count: jest.fn(),
  };
  const applicationPanelRole = {
    deleteMany: jest.fn(),
    createMany: jest.fn(),
  };
  const tx = {
    $queryRaw: jest.fn(),
    applicationPanel,
    applicationCapabilityPanel,
    applicationPanelRole,
  };
  const runTransaction = jest.fn(
    async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
  );
  const prisma = {
    applicationRole,
    applicationPanel,
    applicationCapabilityPanel,
    $transaction: runTransaction,
  } as unknown as PrismaService;
  const policy = {
    require: jest.fn(),
  } as unknown as ApplicationPolicyService;
  const mutation = {
    touchDraft: jest.fn(),
    audit: jest.fn(),
    event: jest.fn(),
  } as unknown as ApplicationMutationService;
  const service = new PanelsService(prisma, policy, mutation);
  const actor = {
    id: 'actor-id',
    email: 'owner@example.com',
    username: 'owner',
    isRoot: false,
    sessionId: 'session-id',
    authenticatedAt: new Date('2026-07-29T00:00:00.000Z'),
    roles: [],
    permissions: [],
  };

  beforeEach(() => {
    jest.clearAllMocks();
    tx.$queryRaw.mockResolvedValue([{ id: 'application-id' }]);
    applicationPanel.findFirst.mockResolvedValue({
      id: 'panel-id',
      isActive: true,
      isDefault: false,
    });
    applicationPanel.count.mockResolvedValue(2);
    applicationPanel.updateMany.mockResolvedValue({ count: 1 });
    applicationCapabilityPanel.count.mockResolvedValue(0);
    applicationPanelRole.deleteMany.mockResolvedValue({ count: 1 });
    applicationPanelRole.createMany.mockResolvedValue({ count: 1 });
    applicationPanel.findUniqueOrThrow.mockResolvedValue({
      id: 'panel-id',
      version: 2,
      audienceRoles: [],
    });
    (mutation.touchDraft as jest.Mock).mockResolvedValue(undefined);
    (mutation.audit as jest.Mock).mockResolvedValue(undefined);
    (mutation.event as jest.Mock).mockResolvedValue(undefined);
  });

  it('rejects the key and slug reserved for the internal landing surface', async () => {
    (policy.require as jest.Mock).mockResolvedValue({
      application: {
        workspaceId: 'workspace-id',
        accessMode: ApplicationAccessMode.RBAC,
        panelMode: ApplicationPanelMode.MULTIPLE,
      },
    });

    await expect(
      service.create('az', actor, 'application-id', {
        key: 'surface_landing',
        name: 'Impersonated landing',
        slug: 'customer',
        isDefault: false,
        layoutType: PanelLayoutType.SIDEBAR,
      }),
    ).rejects.toMatchObject({
      response: { code: 'PANEL_IDENTIFIER_RESERVED' },
    });
    await expect(
      service.create('az', actor, 'application-id', {
        key: 'customer',
        name: 'Impersonated landing',
        slug: 'surface-landing',
        isDefault: false,
        layoutType: PanelLayoutType.SIDEBAR,
      }),
    ).rejects.toMatchObject({
      response: { code: 'PANEL_IDENTIFIER_RESERVED' },
    });
    expect(runTransaction).not.toHaveBeenCalled();
  });

  it('excludes default roles from MULTIPLE panel audiences', async () => {
    (policy.require as jest.Mock).mockResolvedValue({
      application: {
        workspaceId: 'workspace-id',
        accessMode: ApplicationAccessMode.RBAC,
        panelMode: ApplicationPanelMode.MULTIPLE,
      },
    });
    applicationRole.findMany.mockResolvedValue([]);

    await expect(
      service.replaceAudienceRoles('az', actor, 'application-id', 'panel-id', {
        roleIds: ['default-role-id'],
        version: 1,
      }),
    ).rejects.toMatchObject({
      response: { code: 'PANEL_AUDIENCE_ROLE_INVALID' },
    });
    expect(applicationRole.findMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['default-role-id'] },
        applicationId: 'application-id',
        isOwner: false,
        isDefault: false,
        isActive: true,
        deletedAt: null,
      },
      select: { id: true },
    });
  });

  it('preserves default-role audiences for SINGLE RBAC applications', async () => {
    (policy.require as jest.Mock).mockResolvedValue({
      application: {
        workspaceId: 'workspace-id',
        accessMode: ApplicationAccessMode.RBAC,
        panelMode: ApplicationPanelMode.SINGLE,
      },
    });
    applicationRole.findMany.mockResolvedValue([{ id: 'default-role-id' }]);

    await expect(
      service.replaceAudienceRoles('az', actor, 'application-id', 'panel-id', {
        roleIds: ['default-role-id'],
        version: 1,
      }),
    ).resolves.toMatchObject({
      success: true,
      data: { panel: { id: 'panel-id' } },
    });
    expect(applicationRole.findMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['default-role-id'] },
        applicationId: 'application-id',
        isOwner: false,
        isActive: true,
        deletedAt: null,
      },
      select: { id: true },
    });
  });

  it('prevents deactivating a panel used by an installed capability', async () => {
    (policy.require as jest.Mock).mockResolvedValue({
      application: {
        workspaceId: 'workspace-id',
        accessMode: ApplicationAccessMode.RBAC,
        panelMode: ApplicationPanelMode.MULTIPLE,
      },
    });
    applicationCapabilityPanel.count.mockResolvedValue(1);

    await expect(
      service.update('az', actor, 'application-id', 'panel-id', {
        isActive: false,
        version: 1,
      }),
    ).rejects.toMatchObject({
      response: { code: 'APPLICATION_PANEL_CAPABILITY_BINDING_IN_USE' },
    });
    expect(applicationCapabilityPanel.count).toHaveBeenCalledWith({
      where: {
        applicationId: 'application-id',
        panelId: 'panel-id',
        capability: { status: { not: 'UNINSTALLED' } },
      },
    });
    expect(applicationPanel.updateMany).not.toHaveBeenCalled();
  });
});
