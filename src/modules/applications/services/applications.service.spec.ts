import {
  ApplicationStatus,
  ApplicationSuspensionSource,
  ApplicationType,
  WorkspaceMemberRole,
} from '@prisma/client';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationsService } from '@/modules/applications/services/applications.service';

const applicationId = '30000000-0000-4000-8000-000000000001';
const workspaceId = '10000000-0000-4000-8000-000000000001';

function actor(overrides: Partial<AuthenticatedUser> = {}): AuthenticatedUser {
  return {
    id: '40000000-0000-4000-8000-000000000001',
    sessionId: '50000000-0000-4000-8000-000000000001',
    authenticatedAt: new Date(),
    username: 'owner',
    email: 'owner@example.test',
    isRoot: false,
    roles: [],
    permissions: [],
    ...overrides,
  };
}

function locked(
  overrides: Partial<{
    status: ApplicationStatus;
    version: number;
    publishedVersion: number;
    deletedAt: Date | null;
    deletedBy: string | null;
    suspendedAt: Date | null;
    suspendedBy: string | null;
    suspensionSource: ApplicationSuspensionSource | null;
    suspensionReasonCode: string | null;
    statusBeforeSuspension: ApplicationStatus | null;
    statusBeforeDeletion: ApplicationStatus | null;
  }> = {},
) {
  return {
    id: applicationId,
    workspaceId,
    status: ApplicationStatus.ACTIVE,
    version: 7,
    publishedVersion: 2,
    deletedAt: null,
    deletedBy: null,
    suspendedAt: null,
    suspendedBy: null,
    suspensionSource: null,
    suspensionReasonCode: null,
    statusBeforeSuspension: null,
    statusBeforeDeletion: null,
    ...overrides,
  };
}

function harness(current: ReturnType<typeof locked>) {
  const domainUpdateMany = jest.fn();
  const tx = {
    $queryRaw: jest
      .fn()
      .mockResolvedValueOnce([{ locked: true }])
      .mockResolvedValueOnce([current]),
    application: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn(),
    },
    previewToken: {
      updateMany: jest.fn().mockResolvedValue({ count: 3 }),
    },
    domainMapping: { updateMany: domainUpdateMany },
  };
  const prisma = {
    $transaction: jest.fn(
      async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    ),
  };
  const policy = {
    require: jest.fn().mockResolvedValue({
      application: {
        ...current,
        workspaceId,
        workspace: { memberships: [] },
      },
      role: WorkspaceMemberRole.OWNER,
    }),
  };
  const mutation = {
    audit: jest.fn().mockResolvedValue(undefined),
    event: jest.fn().mockResolvedValue(undefined),
  };
  const service = new ApplicationsService(
    prisma as never,
    {} as never,
    policy as never,
    mutation as never,
    {} as never,
    {} as never,
    { get: jest.fn((_key: string, fallback: string) => fallback) } as never,
    {} as never,
  );
  return { service, tx, policy, mutation, domainUpdateMany };
}

describe('ApplicationsService authority-aware lifecycle', () => {
  it('soft-deletes with CAS, preserves domain state, and revokes previews', async () => {
    const current = locked({ status: ApplicationStatus.MAINTENANCE });
    const { service, tx, mutation, domainUpdateMany } = harness(current);

    await service.remove('en', actor(), applicationId, { version: 7 });

    expect(tx.application.updateMany).toHaveBeenCalledWith({
      where: { id: applicationId, version: 7, deletedAt: null },
      data: {
        // Jest asymmetric matchers are intentionally typed as `any`.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        deletedAt: expect.any(Date),
        deletedBy: '40000000-0000-4000-8000-000000000001',
        statusBeforeDeletion: ApplicationStatus.MAINTENANCE,
        version: { increment: 1 },
      },
    });
    expect(tx.previewToken.updateMany).toHaveBeenCalledWith({
      where: { applicationId, revokedAt: null },
      data: {
        // Jest asymmetric matchers are intentionally typed as `any`.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        revokedAt: expect.any(Date),
      },
    });
    expect(domainUpdateMany).not.toHaveBeenCalled();
    expect(mutation.audit).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'APPLICATION_DELETED',
        // Jest asymmetric matchers are intentionally typed as `any`.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        newValue: expect.objectContaining({
          statusBeforeDeletion: ApplicationStatus.MAINTENANCE,
          domainStatePreserved: true,
          revokedPreviewTokenCount: 3,
        }),
      }),
    );
  });

  it('restores the exact pre-delete SUSPENDED overlay without changing domains', async () => {
    const deletedAt = new Date();
    const current = locked({
      status: ApplicationStatus.SUSPENDED,
      version: 8,
      deletedAt,
      deletedBy: 'root-id',
      suspendedAt: new Date(),
      suspendedBy: 'root-id',
      suspensionSource: ApplicationSuspensionSource.PLATFORM_OPERATOR,
      suspensionReasonCode: 'SECURITY_REVIEW',
      statusBeforeSuspension: ApplicationStatus.ACTIVE,
      statusBeforeDeletion: ApplicationStatus.SUSPENDED,
    });
    const { service, tx, domainUpdateMany } = harness(current);

    await service.restore('en', actor(), applicationId, { version: 8 });

    expect(tx.application.updateMany).toHaveBeenCalledWith({
      where: { id: applicationId, version: 8, deletedAt },
      data: {
        deletedAt: null,
        deletedBy: null,
        status: ApplicationStatus.SUSPENDED,
        statusBeforeDeletion: null,
        version: { increment: 1 },
      },
    });
    expect(domainUpdateMany).not.toHaveBeenCalled();
  });

  it('serializes canonical restore with create and reports a stable conflict', async () => {
    const current = locked({
      deletedAt: new Date(),
      deletedBy: 'actor-id',
      statusBeforeDeletion: ApplicationStatus.ACTIVE,
    });
    const { service, tx, policy } = harness(current);
    policy.require.mockResolvedValue({
      application: {
        ...current,
        type: ApplicationType.DASHBOARD,
        isCanonical: true,
        workspace: { memberships: [] },
      },
      role: WorkspaceMemberRole.OWNER,
    });
    Object.assign(tx, {
      workspace: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: workspaceId,
          panelMode: 'SINGLE',
        }),
      },
    });
    tx.application.findFirst = jest
      .fn()
      .mockResolvedValue({ id: 'other-canonical-id' });

    await expect(
      service.restore('en', actor(), applicationId, { version: 7 }),
    ).rejects.toMatchObject({
      response: {
        code: 'WORKSPACE_DASHBOARD_EXISTS',
        applicationId: 'other-canonical-id',
      },
    });
    expect(tx.application.updateMany).not.toHaveBeenCalled();
  });

  it('records the exact prior state for platform suspension', async () => {
    const current = locked({ status: ApplicationStatus.MAINTENANCE });
    const { service, tx } = harness(current);
    const root = actor({ isRoot: true });

    await service.platformSuspend('en', root, applicationId, {
      version: 7,
      reasonCode: 'SECURITY_REVIEW',
    });

    expect(tx.application.updateMany).toHaveBeenCalledWith({
      where: {
        id: applicationId,
        version: 7,
        deletedAt: null,
        status: ApplicationStatus.MAINTENANCE,
      },
      // Jest asymmetric matchers are intentionally typed as `any`.
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      data: expect.objectContaining({
        status: ApplicationStatus.SUSPENDED,
        suspendedBy: root.id,
        suspensionSource: ApplicationSuspensionSource.PLATFORM_OPERATOR,
        suspensionReasonCode: 'SECURITY_REVIEW',
        statusBeforeSuspension: ApplicationStatus.MAINTENANCE,
        version: { increment: 1 },
      }),
    });
  });

  it('does not let tenants delete a suspended application', async () => {
    const current = locked({
      status: ApplicationStatus.SUSPENDED,
      suspensionSource: ApplicationSuspensionSource.PLATFORM_OPERATOR,
    });
    const { service, tx } = harness(current);

    await expect(
      service.remove('en', actor(), applicationId, { version: 7 }),
    ).rejects.toMatchObject({
      response: { code: 'APPLICATION_PLATFORM_SUSPENDED' },
    });
    expect(tx.application.updateMany).not.toHaveBeenCalled();
  });

  it('does not let tenants update settings under a platform hold', async () => {
    const current = locked({
      status: ApplicationStatus.SUSPENDED,
      suspensionSource: ApplicationSuspensionSource.PLATFORM_OPERATOR,
    });
    const { service, tx } = harness(current);

    await expect(
      service.update('en', actor(), applicationId, {
        version: 7,
        name: 'Blocked rename',
      }),
    ).rejects.toMatchObject({
      response: { code: 'APPLICATION_PLATFORM_SUSPENDED' },
    });
    expect(tx.application.updateMany).not.toHaveBeenCalled();
  });

  it('does not let the platform endpoint release another authority source', async () => {
    const current = locked({
      status: ApplicationStatus.SUSPENDED,
      suspensionSource: ApplicationSuspensionSource.SECURITY,
      statusBeforeSuspension: ApplicationStatus.ACTIVE,
    });
    const { service, tx } = harness(current);

    await expect(
      service.platformReactivate('en', actor({ isRoot: true }), applicationId, {
        version: 7,
      }),
    ).rejects.toMatchObject({
      response: { code: 'APPLICATION_SUSPENSION_SOURCE_MISMATCH' },
    });
    expect(tx.application.updateMany).not.toHaveBeenCalled();
  });

  it('rejects stale versions and stale authentication', async () => {
    const versionHarness = harness(locked({ version: 9 }));
    await expect(
      versionHarness.service.remove('en', actor(), applicationId, {
        version: 8,
      }),
    ).rejects.toMatchObject({
      response: { code: 'APPLICATION_VERSION_CONFLICT' },
    });

    const authHarness = harness(locked());
    await expect(
      authHarness.service.remove(
        'en',
        actor({ authenticatedAt: new Date(Date.now() - 601_000) }),
        applicationId,
        { version: 7 },
      ),
    ).rejects.toMatchObject({
      response: { code: 'AUTH_RECENT_LOGIN_REQUIRED' },
      status: 401,
    });
  });

  it('requires Root authority before reading platform lifecycle state', async () => {
    const { service, policy } = harness(locked());

    await expect(
      service.platformSuspend('en', actor(), applicationId, {
        version: 7,
        reasonCode: 'SECURITY_REVIEW',
      }),
    ).rejects.toMatchObject({
      response: { code: 'ROOT_ACCESS_REQUIRED' },
    });
    expect(policy.require).not.toHaveBeenCalled();
  });

  it('uses audience-aware actions and redacts suspension actors from tenants', async () => {
    const suspended = locked({
      status: ApplicationStatus.SUSPENDED,
      suspendedBy: 'internal-root-id',
      suspensionSource: ApplicationSuspensionSource.PLATFORM_OPERATOR,
      suspensionReasonCode: 'INTERNAL_SECURITY_REASON',
      statusBeforeSuspension: ApplicationStatus.ACTIVE,
    });
    const prisma = {
      application: { findMany: jest.fn().mockResolvedValue([suspended]) },
    };
    const workspacePolicy = {
      require: jest.fn().mockResolvedValue({
        workspace: { id: workspaceId, name: 'Workspace', slug: 'workspace' },
        effectiveRole: WorkspaceMemberRole.OWNER,
      }),
    };
    const service = new ApplicationsService(
      prisma as never,
      workspacePolicy as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const tenantResponse = await service.list('en', actor(), workspaceId);
    const tenantApplication = tenantResponse.data?.applications[0] as Record<
      string,
      unknown
    > & { allowedActions: string[]; lifecycle: Record<string, unknown> };
    expect(tenantApplication.allowedActions).toEqual([]);
    expect(tenantApplication).not.toHaveProperty('suspendedBy');
    expect(tenantApplication).not.toHaveProperty('suspensionReasonCode');
    expect(tenantApplication.lifecycle).not.toHaveProperty('suspendedBy');
    expect(tenantApplication.lifecycle).not.toHaveProperty(
      'suspensionReasonCode',
    );

    const platformResponse = await service.platformList(
      'en',
      actor({ isRoot: true }),
    );
    const platformApplication = platformResponse.data
      ?.applications[0] as Record<string, unknown> & {
      allowedActions: string[];
    };
    expect(platformApplication.allowedActions).toEqual(['PLATFORM_REACTIVATE']);
    expect(platformApplication).toHaveProperty(
      'suspendedBy',
      'internal-root-id',
    );
  });
});
