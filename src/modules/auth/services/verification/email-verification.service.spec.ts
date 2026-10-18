import {
  ApplicationAccessMode,
  ApplicationMembershipStatus,
  ApplicationPanelMode,
  ApplicationRegistrationMode,
  ApplicationStatus,
} from '@prisma/client';
import type { JobsOptions } from 'bullmq';
import type { VerifyEmailJob } from '@/modules/auth/queues/auth-mail.types';
import { EmailVerificationService } from '@/modules/auth/services/verification/email-verification.service';

describe('EmailVerificationService mail queue identity', () => {
  it('assigns a fresh UUID without changing the existing retry policy', async () => {
    const queued: Array<{
      name: string;
      job: VerifyEmailJob;
      options: JobsOptions;
    }> = [];
    const add = jest.fn(
      (name: string, job: VerifyEmailJob, options: JobsOptions) => {
        queued.push({ name, job, options });
        return Promise.resolve({});
      },
    );
    const tx = {
      emailVerificationToken: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: jest.fn().mockResolvedValue({}),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      user: {
        findFirst: jest.fn().mockResolvedValue({
          id: '40000000-0000-4000-8000-000000000001',
          email: 'member@example.com',
          emailVerified: false,
        }),
      },
      emailVerificationToken: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      $transaction: jest.fn(
        (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
      ),
    };
    const config = {
      get: jest.fn((key: string, fallback: unknown) => {
        if (key === 'APP_FRONTEND_URL') return 'https://app.example.com';
        return fallback;
      }),
    };
    const service = new EmailVerificationService(
      prisma as never,
      config as never,
      { get: jest.fn().mockReturnValue({ ip: '127.0.0.1' }) } as never,
      { add } as never,
      { record: jest.fn().mockResolvedValue({}) },
    );

    await service.request('en', { email: ' Member@Example.com ' });
    await service.request('en', { email: 'member@example.com' });

    expect(add).toHaveBeenCalledTimes(2);
    for (const mail of queued) {
      expect(mail.name).toBe('verify-email');
      expect(mail.job.type).toBe('VERIFY_EMAIL');
      expect(mail.options.jobId).toMatch(UUID_V4);
      expect(mail.options).toEqual({
        jobId: mail.options.jobId,
        attempts: 8,
        backoff: { type: 'exponential', delay: 5_000 },
        removeOnComplete: 1000,
        removeOnFail: { age: 7 * 24 * 60 * 60, count: 5_000 },
        keepLogs: 100,
        stackTraceLimit: 20,
      });
    }
    expect(queued[1]?.options.jobId).not.toBe(queued[0]?.options.jobId);
  });
});

describe('EmailVerificationService pending application registration', () => {
  const baseRegistration = {
    id: '10000000-0000-4000-8000-000000000001',
    applicationId: '20000000-0000-4000-8000-000000000001',
    workspaceId: '30000000-0000-4000-8000-000000000001',
    accessMode: ApplicationAccessMode.SIMPLE,
    panelMode: ApplicationPanelMode.SINGLE,
    registrationMode: ApplicationRegistrationMode.PUBLIC,
    registrationRoleId: null,
    applicationStatus: ApplicationStatus.ACTIVE,
    publishedVersion: 1,
    applicationDeletedAt: null,
    workspaceDeletedAt: null,
  };

  it('row-locks and activates a still-eligible pending registration', async () => {
    const test = harness(baseRegistration);

    await test.service.confirm('en', { token: 'verification-token' });

    expect(test.tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(
      test.membershipWrites.map((write) => dataOf(write).status),
    ).toContain(ApplicationMembershipStatus.ACTIVE);
    expect(test.eventWrites.map((write) => dataOf(write).eventType)).toContain(
      'application.self_registration.completed.v1',
    );
  });

  it.each([
    [
      'closed registration',
      { registrationMode: ApplicationRegistrationMode.CLOSED },
      'REGISTRATION_CLOSED',
    ],
    [
      'deleted application',
      { applicationDeletedAt: new Date('2026-01-01T00:00:00.000Z') },
      'APPLICATION_DELETED',
    ],
    [
      'deleted workspace',
      { workspaceDeletedAt: new Date('2026-01-01T00:00:00.000Z') },
      'PARENT_WORKSPACE_DELETED',
    ],
    [
      'inactive application',
      { applicationStatus: ApplicationStatus.MAINTENANCE },
      'APPLICATION_INACTIVE',
    ],
    ['missing publication', { publishedVersion: 0 }, 'PUBLICATION_MISSING'],
  ] as const)(
    'invalidates a pending membership when %s makes it ineligible',
    async (_label, override, reason) => {
      const test = harness({ ...baseRegistration, ...override });

      await test.service.confirm('en', { token: 'verification-token' });

      const invalidation = test.membershipWrites.find(
        (write) =>
          dataOf(write).status === ApplicationMembershipStatus.SUSPENDED,
      );
      expect(invalidation).toBeDefined();
      expect(dataOf(invalidation)).not.toHaveProperty('deletedAt');
      const event = test.eventWrites.find(
        (write) =>
          dataOf(write).eventType ===
          'application.self_registration.invalidated.v1',
      );
      expect(record(dataOf(event).payload).reason).toBe(reason);
    },
  );

  it('invalidates stale RBAC assignments when the registration role changed', async () => {
    const test = harness(
      {
        ...baseRegistration,
        accessMode: ApplicationAccessMode.RBAC,
        panelMode: ApplicationPanelMode.MULTIPLE,
        registrationRoleId: 'current-audience-role',
      },
      [
        {
          role: {
            id: 'default-role',
            isActive: true,
            isOwner: false,
            isDefault: true,
            deletedAt: null,
            panels: [],
          },
        },
        {
          role: {
            id: 'previous-audience-role',
            isActive: true,
            isOwner: false,
            isDefault: false,
            deletedAt: null,
            panels: [{ panelId: 'patient-panel' }],
          },
        },
      ],
    );

    await test.service.confirm('en', { token: 'verification-token' });

    const event = test.eventWrites.find(
      (write) =>
        dataOf(write).eventType ===
        'application.self_registration.invalidated.v1',
    );
    expect(record(dataOf(event).payload).reason).toBe(
      'REGISTRATION_ROLE_INELIGIBLE',
    );
  });
});

function harness(
  registration: Record<string, unknown>,
  assignments: Array<Record<string, unknown>> = [],
) {
  const membershipWrites: unknown[] = [];
  const eventWrites: unknown[] = [];
  const tx = {
    emailVerificationToken: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    user: { update: jest.fn().mockResolvedValue({}) },
    applicationMembership: {
      findMany: jest.fn().mockResolvedValue([{ id: registration.id }]),
      updateMany: jest.fn((input: unknown) => {
        membershipWrites.push(input);
        return Promise.resolve({ count: 1 });
      }),
    },
    publishedVersion: {
      findUnique: jest.fn().mockResolvedValue({ snapshot: { panels: [] } }),
    },
    applicationRoleAssignment: {
      findMany: jest.fn().mockResolvedValue(assignments),
    },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
    outboxEvent: {
      create: jest.fn((input: unknown) => {
        eventWrites.push(input);
        return Promise.resolve({});
      }),
    },
    $queryRaw: jest.fn().mockResolvedValue([registration]),
  };
  const prisma = {
    emailVerificationToken: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'token-id',
        userId: '40000000-0000-4000-8000-000000000001',
        purpose: 'VERIFY_EMAIL',
        supersededAt: null,
        usedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
        user: {},
      }),
    },
    $transaction: jest.fn((callback: (client: typeof tx) => Promise<unknown>) =>
      callback(tx),
    ),
  };
  const outbox = { record: jest.fn().mockResolvedValue({}) };
  return {
    tx,
    membershipWrites,
    eventWrites,
    service: new EmailVerificationService(
      prisma as never,
      { get: jest.fn() } as never,
      { get: jest.fn().mockReturnValue({ ip: '127.0.0.1' }) } as never,
      { add: jest.fn() } as never,
      outbox,
    ),
  };
}

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function dataOf(value: unknown): Record<string, unknown> {
  return record(record(value).data);
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
