import {
  ApplicationMembershipStatus,
  WorkspaceMemberRole,
} from '@prisma/client';
import { HttpException, HttpStatus } from '@nestjs/common';
import { WorkspaceMembersService } from '@/modules/workspaces/services/workspace-members.service';

const workspaceId = '10000000-0000-4000-8000-000000000001';
const membershipId = '10000000-0000-4000-8000-000000000002';
const memberUserId = '10000000-0000-4000-8000-000000000003';
const actorId = '10000000-0000-4000-8000-000000000004';

function harness(
  applicationMemberships: Array<{
    id: string;
    applicationId: string;
    status: ApplicationMembershipStatus;
  }> = [],
) {
  const auditWrites: unknown[] = [];
  const eventWrites: unknown[] = [];
  const tx = {
    $queryRaw: jest
      .fn()
      .mockResolvedValueOnce([{ id: workspaceId }])
      .mockResolvedValueOnce([{ id: membershipId }])
      .mockResolvedValueOnce(applicationMemberships),
    workspaceMembership: {
      findFirst: jest.fn().mockResolvedValue({
        id: membershipId,
        workspaceId,
        userId: memberUserId,
        role: WorkspaceMemberRole.MEMBER,
        isActive: true,
        version: 3,
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    applicationMembership: {
      updateMany: jest
        .fn()
        .mockResolvedValue({ count: applicationMemberships.length }),
    },
    auditLog: {
      create: jest.fn((input: unknown) => {
        auditWrites.push(input);
        return Promise.resolve({});
      }),
    },
    outboxEvent: {
      create: jest.fn((input: unknown) => {
        eventWrites.push(input);
        return Promise.resolve({});
      }),
    },
  };
  const prisma = {
    $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
      callback(tx),
    ),
  };
  const policy = {
    require: jest.fn().mockResolvedValue({
      effectiveRole: WorkspaceMemberRole.OWNER,
    }),
  };
  const context = { get: jest.fn().mockReturnValue({ ip: '127.0.0.1' }) };
  return {
    service: new WorkspaceMembersService(
      prisma as never,
      policy as never,
      context as never,
      {} as never,
      { enqueue: jest.fn() } as never,
      { getOrThrow: jest.fn() } as never,
    ),
    prisma,
    policy,
    tx,
    auditWrites,
    eventWrites,
  };
}

describe('WorkspaceMembersService removal cascade', () => {
  it('suspends active and pending descendant application memberships in the removal transaction', async () => {
    const descendants = [
      {
        id: '20000000-0000-4000-8000-000000000001',
        applicationId: '30000000-0000-4000-8000-000000000001',
        status: ApplicationMembershipStatus.ACTIVE,
      },
      {
        id: '20000000-0000-4000-8000-000000000002',
        applicationId: '30000000-0000-4000-8000-000000000002',
        status: ApplicationMembershipStatus.PENDING_VERIFICATION,
      },
    ];
    const { service, prisma, tx, auditWrites, eventWrites } =
      harness(descendants);

    await service.remove(
      'en',
      { id: actorId } as never,
      workspaceId,
      membershipId,
      { version: 3 },
    );

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.workspaceMembership.updateMany).toHaveBeenCalledWith({
      where: {
        id: membershipId,
        workspaceId,
        isActive: true,
        version: 3,
      },
      data: { isActive: false, version: { increment: 1 } },
    });
    expect(tx.applicationMembership.updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: descendants.map(({ id }) => id) },
        userId: memberUserId,
        deletedAt: null,
        status: {
          in: [
            ApplicationMembershipStatus.ACTIVE,
            ApplicationMembershipStatus.PENDING_VERIFICATION,
          ],
        },
      },
      data: {
        status: ApplicationMembershipStatus.SUSPENDED,
        version: { increment: 1 },
      },
    });
    const removalAudit = auditWrites.find(
      (write) => dataOf(write).action === 'WORKSPACE_MEMBER_REMOVED',
    );
    expect(dataOf(removalAudit)).toMatchObject({
      action: 'WORKSPACE_MEMBER_REMOVED',
      resourceId: membershipId,
      newValue: {
        userId: memberUserId,
        suspendedApplicationMembershipCount: 2,
        suspendedApplicationMembershipIds: descendants.map(({ id }) => id),
      },
    });
    const removalEvent = eventWrites.find(
      (write) => dataOf(write).eventType === 'workspace.membership.removed.v1',
    );
    expect(dataOf(removalEvent)).toMatchObject({
      eventType: 'workspace.membership.removed.v1',
      payload: {
        suspendedApplicationMembershipCount: 2,
        suspendedApplicationMembershipIds: descendants.map(({ id }) => id),
      },
    });
    const cascadeEvent = eventWrites.find(
      (write) =>
        dataOf(write).eventType ===
          'application.membership.suspended_by_workspace.v1' &&
        dataOf(write).aggregateId === descendants[0].id,
    );
    expect(dataOf(cascadeEvent)).toMatchObject({
      eventType: 'application.membership.suspended_by_workspace.v1',
      aggregateId: descendants[0].id,
      payload: {
        applicationId: descendants[0].applicationId,
        previousStatus: ApplicationMembershipStatus.ACTIVE,
        status: ApplicationMembershipStatus.SUSPENDED,
      },
    });
  });

  it('records a zero-sized cascade when no descendant access is active', async () => {
    const { service, tx, auditWrites } = harness();

    await service.remove(
      'en',
      { id: actorId } as never,
      workspaceId,
      membershipId,
      { version: 3 },
    );

    expect(tx.applicationMembership.updateMany).not.toHaveBeenCalled();
    const removalAudit = auditWrites.find(
      (write) => dataOf(write).action === 'WORKSPACE_MEMBER_REMOVED',
    );
    expect(dataOf(removalAudit)).toMatchObject({
      action: 'WORKSPACE_MEMBER_REMOVED',
      newValue: {
        suspendedApplicationMembershipCount: 0,
        suspendedApplicationMembershipIds: [],
      },
    });
  });

  it('aborts the domain action if the locked cascade cannot be fully applied', async () => {
    const descendants = [
      {
        id: '20000000-0000-4000-8000-000000000001',
        applicationId: '30000000-0000-4000-8000-000000000001',
        status: ApplicationMembershipStatus.ACTIVE,
      },
    ];
    const { service, tx } = harness(descendants);
    tx.applicationMembership.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.remove(
        'en',
        { id: actorId } as never,
        workspaceId,
        membershipId,
        { version: 3 },
      ),
    ).rejects.toMatchObject({
      response: { code: 'APPLICATION_MEMBERSHIP_CASCADE_CONFLICT' },
    });
    expect(tx.auditLog.create).not.toHaveBeenCalled();
    expect(tx.outboxEvent.create).not.toHaveBeenCalled();
  });
});

describe('WorkspaceMembersService invitation quota serialization', () => {
  it('queues a localized one-time invitation only after durable state commits', async () => {
    const { service, tx, mailProducer, config, invitationExpiresAt } =
      invitationHarness();

    const result = await service.invite('en', invitationActor(), workspaceId, {
      email: 'Member@Example.com',
      role: WorkspaceMemberRole.MEMBER,
      expiresInHours: 72,
    });

    const responseInvitation = record(record(record(result).data).invitation);
    const rawToken = String(responseInvitation.token);
    expect(rawToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(config.getOrThrow).toHaveBeenCalledWith('APP_FRONTEND_URL');
    expect(mailProducer.enqueue).toHaveBeenCalledTimes(1);
    const [jobName, queuedValue] = mailProducer.enqueue.mock.calls[0] as [
      string,
      unknown,
    ];
    const queuedJob = record(queuedValue);
    expect(jobName).toBe('workspace-invitation');
    expect(queuedJob).toMatchObject({
      type: 'WORKSPACE_INVITATION',
      to: 'member@example.com',
      language: 'en',
      workspaceName: 'Acme Workspace',
      expiresAt: invitationExpiresAt.toISOString(),
    });
    const invitationUrl = new URL(String(queuedJob.invitationUrl));
    expect(invitationUrl.origin).toBe('https://smartweb.example');
    expect(invitationUrl.pathname).toBe('/auth/workspace-invitation');
    expect(invitationUrl.searchParams.get('token')).toBe(rawToken);
    expect(tx.outboxEvent.create.mock.invocationCallOrder[0]).toBeLessThan(
      mailProducer.enqueue.mock.invocationCallOrder[0],
    );

    const durableWrites = JSON.stringify({
      audit: tx.auditLog.create.mock.calls,
      outbox: tx.outboxEvent.create.mock.calls,
    });
    expect(durableWrites).not.toContain(rawToken);
  });

  it('replaces the same pending reservation before counting a new invite', async () => {
    const { service, tx, entitlements } = invitationHarness();

    await service.invite('en', invitationActor(), workspaceId, {
      email: 'member@example.com',
      role: WorkspaceMemberRole.MEMBER,
      expiresInHours: 72,
    });

    expect(entitlements.lockBillingAccount).toHaveBeenCalledWith(
      tx,
      'billing-account-id',
    );
    expect(
      tx.workspaceInvitation.updateMany.mock.invocationCallOrder[0],
    ).toBeLessThan(tx.workspaceInvitation.count.mock.invocationCallOrder[0]);
    expect(entitlements.assertWithinLimit).toHaveBeenCalledWith(
      workspaceId,
      'team_members.max',
      1,
      'TEAM_MEMBER_PLAN_LIMIT_REACHED',
      expect.any(String),
      tx,
    );
    expect(
      entitlements.assertWithinLimit.mock.invocationCallOrder[0],
    ).toBeLessThan(tx.workspaceInvitation.create.mock.invocationCallOrder[0]);
  });

  it('does not enqueue mail when the invitation transaction fails', async () => {
    const { service, entitlements, mailProducer } = invitationHarness();
    entitlements.assertWithinLimit.mockRejectedValue(
      new HttpException(
        { code: 'TEAM_MEMBER_PLAN_LIMIT_REACHED' },
        HttpStatus.PAYMENT_REQUIRED,
      ),
    );

    await expect(
      service.invite('en', invitationActor(), workspaceId, {
        email: 'member@example.com',
        role: WorkspaceMemberRole.MEMBER,
        expiresInHours: 72,
      }),
    ).rejects.toMatchObject({
      response: { code: 'TEAM_MEMBER_PLAN_LIMIT_REACHED' },
    });
    expect(mailProducer.enqueue).not.toHaveBeenCalled();
  });

  it('accepts a reserved seat without double-counting its own invitation', async () => {
    const { service, tx, entitlements } = invitationHarness();

    await service.accept('en', invitationActor(), 'a'.repeat(43));

    expect(entitlements.assertWithinLimit).toHaveBeenCalledWith(
      workspaceId,
      'team_members.max',
      1,
      'TEAM_MEMBER_PLAN_LIMIT_REACHED',
      expect.any(String),
      tx,
    );
    expect(tx.workspaceInvitation.count).toHaveBeenCalledWith({
      where: {
        workspaceId,
        id: { not: 'invitation-id' },
        status: 'PENDING',
        // Jest asymmetric matchers are intentionally untyped.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        expiresAt: { gt: expect.any(Date) },
      },
    });
    expect(tx.workspaceMembership.create).toHaveBeenCalledTimes(1);
    expect(tx.workspaceInvitation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'invitation-id' },
        // Jest asymmetric matchers are intentionally untyped.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({ status: 'ACCEPTED' }),
      }),
    );
  });

  it('blocks an old invite after downgrade makes existing reservations exceed the limit', async () => {
    const { service, tx, entitlements } = invitationHarness();
    tx.workspaceMembership.count.mockResolvedValue(2);
    tx.workspaceInvitation.count.mockResolvedValue(1);
    entitlements.assertWithinLimit.mockRejectedValue(
      new HttpException(
        { code: 'TEAM_MEMBER_PLAN_LIMIT_REACHED' },
        HttpStatus.PAYMENT_REQUIRED,
      ),
    );

    await expect(
      service.accept('en', invitationActor(), 'a'.repeat(43)),
    ).rejects.toMatchObject({
      response: { code: 'TEAM_MEMBER_PLAN_LIMIT_REACHED' },
    });

    expect(tx.workspaceMembership.create).not.toHaveBeenCalled();
    expect(tx.workspaceInvitation.update).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
    expect(tx.outboxEvent.create).not.toHaveBeenCalled();
  });

  it('keeps locking but explicitly bypasses team quota for Root', async () => {
    const { service, tx, entitlements } = invitationHarness();

    await service.accept(
      'en',
      invitationActor({ isRoot: true }),
      'a'.repeat(43),
    );

    expect(entitlements.lockBillingAccount).toHaveBeenCalledWith(
      tx,
      'billing-account-id',
    );
    expect(entitlements.assertWithinLimit).not.toHaveBeenCalled();
    expect(tx.workspaceMembership.count).not.toHaveBeenCalled();
    expect(tx.workspaceMembership.create).toHaveBeenCalledTimes(1);
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: {
        userId: actorId,
        workspaceId,
        action: 'WORKSPACE_INVITATION_ACCEPTED',
        resource: 'WorkspaceMembership',
        resourceId: membershipId,
        newValue: {
          invitationId: 'invitation-id',
          userId: actorId,
          role: WorkspaceMemberRole.MEMBER,
          quotaBypassed: true,
        },
        ipAddress: '127.0.0.1',
        status: 'SUCCESS',
      },
    });
    expect(tx.outboxEvent.create).toHaveBeenCalledWith({
      data: {
        eventType: 'workspace.membership.created.v1',
        aggregateType: 'WorkspaceMembership',
        aggregateId: membershipId,
        payload: {
          workspaceId,
          actorId,
          invitationId: 'invitation-id',
          userId: actorId,
          role: WorkspaceMemberRole.MEMBER,
          quotaBypassed: true,
        },
      },
    });
  });
});

function invitationActor(overrides: Record<string, unknown> = {}) {
  return {
    id: actorId,
    email: 'member@example.com',
    isRoot: false,
    ...overrides,
  } as never;
}

function invitationHarness() {
  const invitationExpiresAt = new Date(Date.now() + 60_000);
  const invitation = {
    id: 'invitation-id',
    workspaceId,
    email: 'member@example.com',
    role: WorkspaceMemberRole.MEMBER,
    status: 'PENDING',
    invitedBy: 'owner-id',
    expiresAt: invitationExpiresAt,
    workspace: {
      id: workspaceId,
      name: 'Acme Workspace',
      billingAccountId: 'billing-account-id',
      deletedAt: null,
    },
  };
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: workspaceId }]),
    workspaceMembership: {
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(1),
      create: jest.fn().mockResolvedValue({ id: membershipId }),
      update: jest.fn().mockResolvedValue({ id: membershipId }),
    },
    workspaceInvitation: {
      findUnique: jest.fn().mockResolvedValue(invitation),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn().mockResolvedValue(invitation),
      update: jest.fn().mockResolvedValue(invitation),
    },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
    outboxEvent: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma = {
    workspaceInvitation: {
      findUnique: jest.fn().mockResolvedValue({
        id: invitation.id,
        workspaceId,
        workspace: { billingAccountId: 'billing-account-id' },
      }),
    },
    workspaceMembership: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        id: membershipId,
        roles: [],
      }),
    },
    $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
      callback(tx),
    ),
  };
  const entitlements = {
    lockBillingAccount: jest.fn().mockResolvedValue(undefined),
    assertWithinLimit: jest.fn().mockResolvedValue(undefined),
  };
  const mailProducer = {
    enqueue: jest.fn().mockResolvedValue({ id: 'mail-job-id' }),
  };
  const config = {
    getOrThrow: jest.fn().mockReturnValue('https://smartweb.example/base/'),
  };
  const service = new WorkspaceMembersService(
    prisma as never,
    {
      require: jest.fn().mockResolvedValue({
        workspace: invitation.workspace,
        effectiveRole: WorkspaceMemberRole.OWNER,
      }),
    } as never,
    { get: jest.fn().mockReturnValue({ ip: '127.0.0.1' }) } as never,
    entitlements as never,
    mailProducer as never,
    config as never,
  );
  return {
    service,
    tx,
    entitlements,
    mailProducer,
    config,
    invitationExpiresAt,
  };
}

function dataOf(value: unknown): Record<string, unknown> {
  return record(record(value).data);
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
