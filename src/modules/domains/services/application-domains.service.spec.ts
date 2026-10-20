import {
  DomainMappingStatus,
  DomainMappingType,
  DomainSuspensionSource,
} from '@prisma/client';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationDomainsService } from '@/modules/domains/services/application-domains.service';

const applicationId = '30000000-0000-4000-8000-000000000001';
const domainId = '60000000-0000-4000-8000-000000000001';

function actor(overrides: Partial<AuthenticatedUser> = {}): AuthenticatedUser {
  return {
    id: '40000000-0000-4000-8000-000000000001',
    sessionId: '50000000-0000-4000-8000-000000000001',
    authenticatedAt: new Date(),
    username: 'root',
    email: 'root@example.test',
    isRoot: true,
    roles: [],
    permissions: [],
    ...overrides,
  };
}

function domain(
  overrides: Partial<{
    status: DomainMappingStatus;
    type: DomainMappingType;
    version: number;
    verifiedAt: Date | null;
    isPrimary: boolean;
    suspensionSource: DomainSuspensionSource | null;
    suspensionReasonCode: string | null;
    statusBeforeSuspension: DomainMappingStatus | null;
    suspendedAt: Date | null;
  }> = {},
) {
  return {
    id: domainId,
    applicationId,
    hostname: 'custom.example.test',
    type: DomainMappingType.CUSTOM,
    status: DomainMappingStatus.ACTIVE,
    version: 3,
    verifiedAt: new Date(),
    isPrimary: false,
    suspensionSource: null,
    suspensionReasonCode: null,
    statusBeforeSuspension: null,
    suspendedAt: null,
    application: { workspaceId: 'workspace-id' },
    ...overrides,
  };
}

function harness(current: ReturnType<typeof domain>) {
  const result = {
    ...current,
    status: DomainMappingStatus.SUSPENDED,
    suspensionSource: DomainSuspensionSource.PLATFORM_OPERATOR,
    suspensionReasonCode: 'SECURITY_REVIEW',
    statusBeforeSuspension: current.status,
    suspendedAt: new Date(),
  };
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(0),
    $queryRaw: jest.fn().mockResolvedValue([{ id: domainId }]),
    domainMapping: {
      findFirst: jest.fn().mockResolvedValue(current),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn(),
      findUniqueOrThrow: jest.fn().mockResolvedValue(result),
    },
  };
  const prisma = {
    $transaction: jest.fn(
      async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    ),
    domainMapping: {
      findFirst: jest.fn().mockResolvedValue(current),
      findMany: jest.fn().mockResolvedValue([current]),
    },
  };
  const mutation = {
    audit: jest.fn().mockResolvedValue(undefined),
    event: jest.fn().mockResolvedValue(undefined),
  };
  const service = new ApplicationDomainsService(
    prisma as never,
    {
      require: jest.fn().mockResolvedValue({
        application: { workspaceId: 'workspace-id' },
      }),
    } as never,
    mutation as never,
    { cnameTarget: jest.fn().mockReturnValue('domains.example.test') } as never,
    {} as never,
    { get: jest.fn((_key: string, fallback: number) => fallback) } as never,
    {} as never,
  );
  return { service, prisma, tx, mutation, result };
}

describe('ApplicationDomainsService suspension authority', () => {
  it('stores cause and exact prior state with an atomic Root CAS', async () => {
    const current = domain({ status: DomainMappingStatus.VERIFICATION_FAILED });
    const { service, tx, mutation } = harness(current);

    const response = await service.rootSuspend('en', actor(), domainId, {
      version: 3,
      reasonCode: 'SECURITY_REVIEW',
    });

    expect(tx.domainMapping.updateMany).toHaveBeenCalledWith({
      where: {
        id: domainId,
        version: 3,
        deletedAt: null,
        status: DomainMappingStatus.VERIFICATION_FAILED,
      },
      // Jest asymmetric matchers are intentionally typed as `any`.
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      data: expect.objectContaining({
        status: DomainMappingStatus.SUSPENDED,
        suspensionSource: DomainSuspensionSource.PLATFORM_OPERATOR,
        suspensionReasonCode: 'SECURITY_REVIEW',
        statusBeforeSuspension: DomainMappingStatus.VERIFICATION_FAILED,
        version: { increment: 1 },
      }),
    });
    const responseData = response.data as {
      domain: { allowedActions: string[] };
    };
    expect(responseData.domain.allowedActions).toEqual(['PLATFORM_REACTIVATE']);
    expect(mutation.event).toHaveBeenCalledWith(
      tx,
      'platform.domain.suspended.v1',
      'DomainMapping',
      domainId,
      expect.objectContaining({
        source: DomainSuspensionSource.PLATFORM_OPERATOR,
        reasonCode: 'SECURITY_REVIEW',
      }),
    );
  });

  it('demotes a primary domain before promoting its fallback', async () => {
    const fallbackId = '60000000-0000-4000-8000-000000000002';
    const current = domain({ isPrimary: true });
    const { service, tx } = harness(current);
    tx.domainMapping.findFirst
      .mockResolvedValueOnce({ applicationId })
      .mockResolvedValueOnce(current)
      .mockResolvedValueOnce({ id: fallbackId });

    await service.rootSuspend('en', actor(), domainId, {
      version: 3,
      reasonCode: 'SECURITY_REVIEW',
    });

    expect(tx.domainMapping.updateMany).toHaveBeenCalledWith(
      // Jest asymmetric matchers are intentionally typed as `any`.
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      expect.objectContaining({
        // Jest asymmetric matchers are intentionally typed as `any`.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          status: DomainMappingStatus.SUSPENDED,
          isPrimary: false,
        }),
      }),
    );
    expect(tx.domainMapping.update).toHaveBeenCalledWith({
      where: { id: fallbackId },
      data: {
        isPrimary: true,
        redirectToPrimary: false,
        version: { increment: 1 },
      },
    });
    expect(
      tx.domainMapping.updateMany.mock.invocationCallOrder[0],
    ).toBeLessThan(tx.domainMapping.update.mock.invocationCallOrder[0]);
  });

  it('reactivates only PLATFORM_OPERATOR holds to their exact prior state', async () => {
    const current = domain({
      status: DomainMappingStatus.SUSPENDED,
      suspensionSource: DomainSuspensionSource.PLATFORM_OPERATOR,
      suspensionReasonCode: 'SECURITY_REVIEW',
      statusBeforeSuspension: DomainMappingStatus.VERIFICATION_FAILED,
      suspendedAt: new Date(),
    });
    const { service, tx } = harness(current);
    tx.domainMapping.findUniqueOrThrow.mockResolvedValue({
      ...current,
      status: DomainMappingStatus.VERIFICATION_FAILED,
      suspensionSource: null,
      suspensionReasonCode: null,
      statusBeforeSuspension: null,
      suspendedAt: null,
      version: 4,
    });

    await service.rootActivate('en', actor(), domainId, { version: 3 });

    expect(tx.domainMapping.updateMany).toHaveBeenCalledWith({
      where: {
        id: domainId,
        version: 3,
        deletedAt: null,
        status: DomainMappingStatus.SUSPENDED,
        suspensionSource: DomainSuspensionSource.PLATFORM_OPERATOR,
      },
      data: {
        status: DomainMappingStatus.VERIFICATION_FAILED,
        suspendedAt: null,
        suspensionSource: null,
        suspensionReasonCode: null,
        statusBeforeSuspension: null,
        version: { increment: 1 },
      },
    });
  });

  it('rejects tenant rotate, update, and remove for a suspended hostname reservation', async () => {
    const current = domain({
      status: DomainMappingStatus.SUSPENDED,
      suspensionSource: DomainSuspensionSource.PLATFORM_OPERATOR,
      suspensionReasonCode: 'SECURITY_REVIEW',
      statusBeforeSuspension: DomainMappingStatus.ACTIVE,
      suspendedAt: new Date(),
    });
    const { service, tx } = harness(current);
    const tenant = actor({ isRoot: false });

    await expect(
      service.rotateChallenge('en', tenant, applicationId, domainId, {
        version: 3,
      }),
    ).rejects.toMatchObject({ response: { code: 'DOMAIN_SUSPENDED' } });
    await expect(
      service.update('en', tenant, applicationId, domainId, {
        version: 3,
        redirectToPrimary: false,
      }),
    ).rejects.toMatchObject({ response: { code: 'DOMAIN_SUSPENDED' } });
    await expect(
      service.remove('en', tenant, applicationId, domainId, { version: 3 }),
    ).rejects.toMatchObject({ response: { code: 'DOMAIN_SUSPENDED' } });
    expect(tx.domainMapping.updateMany).not.toHaveBeenCalled();
    expect(tx.domainMapping.update).not.toHaveBeenCalled();
  });

  it('redacts platform reason and actions from the tenant domain projection', async () => {
    const current = domain({
      status: DomainMappingStatus.SUSPENDED,
      suspensionSource: DomainSuspensionSource.PLATFORM_OPERATOR,
      suspensionReasonCode: 'INTERNAL_SECURITY_REASON',
      statusBeforeSuspension: DomainMappingStatus.ACTIVE,
      suspendedAt: new Date(),
    });
    const { service } = harness(current);

    const response = await service.list(
      'en',
      actor({ isRoot: false }),
      applicationId,
    );
    const responseData = response.data as {
      domains: Array<
        Record<string, unknown> & {
          allowedActions: string[];
          suspension: Record<string, unknown>;
        }
      >;
    };
    const projected = responseData.domains[0];
    expect(projected.allowedActions).toEqual([]);
    expect(projected).not.toHaveProperty('suspensionReasonCode');
    expect(projected.suspension).not.toHaveProperty('reasonCode');
  });

  it('preserves intrinsic status and uses version CAS when a tenant removes a domain', async () => {
    const current = domain({ status: DomainMappingStatus.ACTIVE });
    const { service, tx } = harness(current);

    await service.remove(
      'en',
      actor({ isRoot: false }),
      applicationId,
      domainId,
      { version: 3 },
    );

    expect(tx.domainMapping.updateMany).toHaveBeenCalledWith({
      where: { id: domainId, applicationId, version: 3, deletedAt: null },
      data: {
        isPrimary: false,
        redirectToPrimary: false,
        // Jest asymmetric matchers are intentionally typed as `any`.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        deletedAt: expect.any(Date),
        version: { increment: 1 },
      },
    });
  });

  it('rejects stale Root auth, stale versions, and foreign suspension sources', async () => {
    const staleAuth = harness(domain());
    await expect(
      staleAuth.service.rootSuspend(
        'en',
        actor({ authenticatedAt: new Date(Date.now() - 601_000) }),
        domainId,
        { version: 3, reasonCode: 'SECURITY_REVIEW' },
      ),
    ).rejects.toMatchObject({
      response: { code: 'AUTH_RECENT_LOGIN_REQUIRED' },
      status: 401,
    });

    const staleVersion = harness(domain({ version: 4 }));
    await expect(
      staleVersion.service.rootSuspend('en', actor(), domainId, {
        version: 3,
        reasonCode: 'SECURITY_REVIEW',
      }),
    ).rejects.toMatchObject({
      response: { code: 'DOMAIN_VERSION_CONFLICT' },
    });

    const foreign = harness(
      domain({
        status: DomainMappingStatus.SUSPENDED,
        suspensionSource: DomainSuspensionSource.SECURITY,
        statusBeforeSuspension: DomainMappingStatus.ACTIVE,
        suspendedAt: new Date(),
      }),
    );
    await expect(
      foreign.service.rootActivate('en', actor(), domainId, { version: 3 }),
    ).rejects.toMatchObject({
      response: { code: 'DOMAIN_SUSPENSION_SOURCE_MISMATCH' },
    });
  });
});
