import {
  ApplicationPanelMode,
  WorkspaceMemberRole,
  WorkspaceType,
} from '@prisma/client';
import { HttpException, HttpStatus } from '@nestjs/common';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { WorkspacesService } from '@/modules/workspaces/services/workspaces.service';

const actor = (isRoot = false) =>
  ({
    id: '10000000-0000-4000-8000-000000000001',
    isRoot,
    authenticatedAt: new Date(),
    permissions: [],
  }) as AuthenticatedUser;

const workspace = (deletedAt: Date | null = null) => ({
  id: '20000000-0000-4000-8000-000000000001',
  billingAccountId: '30000000-0000-4000-8000-000000000001',
  name: 'Clinic',
  slug: 'clinic',
  type: WorkspaceType.PERSONAL,
  panelMode: ApplicationPanelMode.SINGLE,
  commerceEnabled: false,
  version: 1,
  createdBy: '10000000-0000-4000-8000-000000000001',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  deletedAt,
  _count: { memberships: 1 },
  memberships: [
    {
      id: '40000000-0000-4000-8000-000000000001',
      role: WorkspaceMemberRole.OWNER,
      version: 3,
    },
  ],
});

describe('WorkspacesService current membership summary', () => {
  it('keeps Root authority separate from the actor actual owner membership', async () => {
    const row = workspace();
    const repository = { listForUser: jest.fn().mockResolvedValue([row]) };
    const service = new WorkspacesService(
      {} as never,
      repository as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const response = await service.list('en', actor(true), {
      includeDeleted: false,
      deletedOnly: false,
    });

    expect(response.data.workspaces).toEqual([
      expect.objectContaining({
        id: row.id,
        membershipRole: 'ROOT',
        currentMembership: row.memberships[0],
      }),
    ]);
  });

  it('returns null current membership for a platform viewer without tenant membership', async () => {
    const row = { ...workspace(), memberships: [] };
    const repository = { listForUser: jest.fn().mockResolvedValue([row]) };
    const platformActor = {
      ...actor(),
      permissions: ['Workspaces.View'],
    };
    const service = new WorkspacesService(
      {} as never,
      repository as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const response = await service.list('en', platformActor, {
      includeDeleted: false,
      deletedOnly: false,
    });

    expect(response.data.workspaces).toEqual([
      expect.objectContaining({
        id: row.id,
        membershipRole: 'PLATFORM_ADMIN',
        currentMembership: null,
      }),
    ]);
  });
});

function harness() {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: workspace().id }]),
    workspace: {
      create: jest.fn().mockResolvedValue(workspace()),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
    outboxEvent: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma = {
    workspace: { findFirst: jest.fn().mockResolvedValue(null) },
    $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
      callback(tx),
    ),
  };
  const policy = {
    require: jest.fn().mockResolvedValue({
      workspace: workspace(),
      effectiveRole: WorkspaceMemberRole.OWNER,
    }),
  };
  const entitlements = {
    requirePersonalAccount: jest
      .fn()
      .mockResolvedValue({ id: workspace().billingAccountId }),
    lockBillingAccount: jest.fn().mockResolvedValue(undefined),
    assertBillingAccountWorkspaceQuota: jest.fn().mockResolvedValue(undefined),
    assertBillingAccountFeatureEnabled: jest.fn().mockResolvedValue(undefined),
  };
  const service = new WorkspacesService(
    prisma as never,
    {} as never,
    policy as never,
    { get: jest.fn().mockReturnValue({ ip: '127.0.0.1' }) } as never,
    entitlements as never,
  );
  return { service, prisma, policy, entitlements, tx };
}

describe('WorkspacesService billing quota serialization', () => {
  it('locks the billing account and resolves quota inside the create transaction', async () => {
    const { service, entitlements, tx } = harness();

    await service.create('en', actor(), {
      name: 'Clinic',
      slug: 'clinic',
      type: WorkspaceType.PERSONAL,
      panelMode: ApplicationPanelMode.SINGLE,
    });

    expect(entitlements.lockBillingAccount).toHaveBeenCalledWith(
      tx,
      workspace().billingAccountId,
    );
    expect(
      entitlements.assertBillingAccountWorkspaceQuota,
    ).toHaveBeenCalledWith(workspace().billingAccountId, tx);
    expect(
      entitlements.lockBillingAccount.mock.invocationCallOrder[0],
    ).toBeLessThan(
      entitlements.assertBillingAccountWorkspaceQuota.mock
        .invocationCallOrder[0],
    );
    expect(
      entitlements.assertBillingAccountWorkspaceQuota.mock
        .invocationCallOrder[0],
    ).toBeLessThan(tx.workspace.create.mock.invocationCallOrder[0]);
  });

  it('keeps the billing lock but explicitly bypasses quota for Root', async () => {
    const { service, entitlements, tx } = harness();

    await service.create('en', actor(true), {
      name: 'Clinic',
      slug: 'clinic',
      type: WorkspaceType.PERSONAL,
      panelMode: ApplicationPanelMode.SINGLE,
    });

    expect(entitlements.lockBillingAccount).toHaveBeenCalledWith(
      tx,
      workspace().billingAccountId,
    );
    expect(
      entitlements.assertBillingAccountWorkspaceQuota,
    ).not.toHaveBeenCalled();
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: {
        userId: actor().id,
        workspaceId: workspace().id,
        action: 'WORKSPACE_CREATED',
        resource: 'Workspace',
        resourceId: workspace().id,
        newValue: {
          billingAccountId: workspace().billingAccountId,
          type: WorkspaceType.PERSONAL,
          panelMode: ApplicationPanelMode.SINGLE,
          quotaBypassed: true,
        },
        ipAddress: '127.0.0.1',
        status: 'SUCCESS',
      },
    });
    expect(tx.outboxEvent.create).toHaveBeenCalledWith({
      data: {
        eventType: 'platform.workspace.created.v1',
        aggregateType: 'Workspace',
        aggregateId: workspace().id,
        payload: {
          workspaceId: workspace().id,
          ownerId: actor().id,
          billingAccountId: workspace().billingAccountId,
          type: WorkspaceType.PERSONAL,
          panelMode: ApplicationPanelMode.SINGLE,
          quotaBypassed: true,
        },
      },
    });
  });

  it('rechecks restore quota under the billing-account and workspace locks', async () => {
    const { service, policy, entitlements, tx } = harness();
    policy.require
      .mockResolvedValueOnce({
        workspace: workspace(new Date('2026-01-02T00:00:00.000Z')),
        effectiveRole: WorkspaceMemberRole.OWNER,
      })
      .mockResolvedValueOnce({
        workspace: workspace(),
        effectiveRole: WorkspaceMemberRole.OWNER,
      });

    await service.restore('en', actor(), workspace().id);

    expect(entitlements.lockBillingAccount).toHaveBeenCalledWith(
      tx,
      workspace().billingAccountId,
    );
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(
      entitlements.assertBillingAccountWorkspaceQuota,
    ).toHaveBeenCalledWith(workspace().billingAccountId, tx);
    expect(tx.workspace.updateMany).toHaveBeenCalledWith({
      where: { id: workspace().id, deletedAt: { not: null } },
      data: {
        deletedAt: null,
        deletedBy: null,
        version: { increment: 1 },
      },
    });
    expect(
      entitlements.lockBillingAccount.mock.invocationCallOrder[0],
    ).toBeLessThan(tx.$queryRaw.mock.invocationCallOrder[0]);
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      entitlements.assertBillingAccountWorkspaceQuota.mock
        .invocationCallOrder[0],
    );
  });

  it('records an explicit Root bypass when restoring a workspace', async () => {
    const { service, policy, entitlements, tx } = harness();
    policy.require
      .mockResolvedValueOnce({
        workspace: workspace(new Date('2026-01-02T00:00:00.000Z')),
        effectiveRole: WorkspaceMemberRole.OWNER,
      })
      .mockResolvedValueOnce({
        workspace: workspace(),
        effectiveRole: WorkspaceMemberRole.OWNER,
      });

    await service.restore('en', actor(true), workspace().id);

    expect(
      entitlements.assertBillingAccountWorkspaceQuota,
    ).not.toHaveBeenCalled();
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: {
        userId: actor().id,
        workspaceId: workspace().id,
        action: 'WORKSPACE_RESTORED',
        resource: 'Workspace',
        resourceId: workspace().id,
        newValue: {
          billingAccountId: workspace().billingAccountId,
          quotaBypassed: true,
        },
        ipAddress: '127.0.0.1',
        status: 'SUCCESS',
      },
    });
    expect(tx.outboxEvent.create).toHaveBeenCalledWith({
      data: {
        eventType: 'platform.workspace.restored.v1',
        aggregateType: 'Workspace',
        aggregateId: workspace().id,
        payload: {
          workspaceId: workspace().id,
          actorId: actor().id,
          billingAccountId: workspace().billingAccountId,
          quotaBypassed: true,
        },
      },
    });
  });

  it('serializes parallel FREE workspace creates so only one can consume the final slot', async () => {
    const { service, entitlements, activeWorkspaceCount } =
      concurrencyHarness();
    const dto = {
      name: 'Clinic',
      slug: 'clinic',
      type: WorkspaceType.PERSONAL,
      panelMode: ApplicationPanelMode.SINGLE,
    };

    const results = await Promise.allSettled([
      service.create('en', actor(), dto),
      service.create('en', actor(), { ...dto, slug: 'clinic-2' }),
    ]);

    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(
      1,
    );
    expect(results.filter(({ status }) => status === 'rejected')).toHaveLength(
      1,
    );
    expect(activeWorkspaceCount()).toBe(1);
    expect(entitlements.lockBillingAccount).toHaveBeenCalledTimes(2);
    expect(
      entitlements.assertBillingAccountWorkspaceQuota,
    ).toHaveBeenCalledTimes(2);
  });
});

function concurrencyHarness() {
  let count = 0;
  let lockTail = Promise.resolve();
  const entitlements = {
    requirePersonalAccount: jest
      .fn()
      .mockResolvedValue({ id: workspace().billingAccountId }),
    lockBillingAccount: jest.fn(
      async (tx: { releaseBillingLock?: () => void }) => {
        const previous = lockTail;
        let release = () => undefined;
        lockTail = new Promise<void>((resolve) => {
          release = resolve;
        });
        await previous;
        tx.releaseBillingLock = release;
      },
    ),
    assertBillingAccountWorkspaceQuota: jest.fn(() =>
      count >= 1
        ? Promise.reject(
            new HttpException(
              { code: 'WORKSPACE_PLAN_LIMIT_REACHED' },
              HttpStatus.PAYMENT_REQUIRED,
            ),
          )
        : Promise.resolve(undefined),
    ),
    assertBillingAccountFeatureEnabled: jest.fn().mockResolvedValue(undefined),
  };
  const prisma = {
    workspace: { findFirst: jest.fn().mockResolvedValue(null) },
    $transaction: jest.fn(
      async (callback: (client: never) => Promise<unknown>) => {
        const tx = {
          releaseBillingLock: undefined as (() => void) | undefined,
          workspace: {
            create: jest.fn().mockImplementation(() => {
              count += 1;
              return Promise.resolve(workspace());
            }),
          },
          auditLog: { create: jest.fn().mockResolvedValue({}) },
          outboxEvent: { create: jest.fn().mockResolvedValue({}) },
        };
        try {
          return await callback(tx as never);
        } finally {
          tx.releaseBillingLock?.();
        }
      },
    ),
  };
  const service = new WorkspacesService(
    prisma as never,
    {} as never,
    {
      require: jest.fn().mockResolvedValue({
        workspace: workspace(),
        effectiveRole: WorkspaceMemberRole.OWNER,
      }),
    } as never,
    { get: jest.fn().mockReturnValue({ ip: '127.0.0.1' }) } as never,
    entitlements as never,
  );
  return {
    service,
    entitlements,
    activeWorkspaceCount: () => count,
  };
}
