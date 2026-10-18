import { ConflictException } from '@nestjs/common';
import { AppointmentStatus, CapabilityAudienceScope } from '@prisma/client';
import { AppointmentTransitionAction } from '@/modules/capabilities/dto/appointment-capability.dto';
import { AppointmentsService } from '@/modules/capabilities/services/appointments.service';

describe('AppointmentsService', () => {
  const runtime = { requireActive: jest.fn() };
  const membershipFindFirst = jest.fn();
  const membershipCount = jest.fn();
  const availabilityFindFirst = jest.fn();
  const availabilityFindMany = jest.fn();
  const appointmentFindFirst = jest.fn();
  const appointmentLookup = jest.fn();
  const appointmentFindMany = jest.fn();
  const appointmentCreate = jest.fn();
  const appointmentUpdateMany = jest.fn();
  const appointmentFindUniqueOrThrow = jest.fn();
  const applicationFindFirst = jest.fn();
  const outboxCreate = jest.fn();
  const queryRaw = jest.fn();
  const audit = jest.fn();
  const event = jest.fn();
  const transactionClient = {
    $queryRaw: queryRaw,
    capabilityAppointmentAvailability: {
      findFirst: availabilityFindFirst,
    },
    capabilityAppointment: {
      findFirst: appointmentFindFirst,
      create: appointmentCreate,
      updateMany: appointmentUpdateMany,
      findUniqueOrThrow: appointmentFindUniqueOrThrow,
    },
  };
  const transaction = jest.fn(
    (callback: (client: typeof transactionClient) => Promise<unknown>) =>
      callback(transactionClient),
  );
  const prisma = {
    application: { findFirst: applicationFindFirst },
    outboxEvent: { create: outboxCreate },
    applicationMembership: {
      findFirst: membershipFindFirst,
      count: membershipCount,
    },
    capabilityAppointmentAvailability: {
      findFirst: availabilityFindFirst,
      findMany: availabilityFindMany,
    },
    capabilityAppointment: {
      findFirst: appointmentLookup,
      findMany: appointmentFindMany,
    },
    $transaction: transaction,
  };
  const mutations = { audit, event };
  const service = new AppointmentsService(
    prisma as never,
    runtime as never,
    mutations as never,
  );
  const actor = { id: 'actor-id', isRoot: false } as never;

  const futureNoon = () => {
    const date = new Date(Date.now() + 7 * 24 * 60 * 60_000);
    date.setUTCHours(12, 0, 0, 0);
    return date;
  };

  const appointmentRecord = (overrides: Record<string, unknown> = {}) => {
    const startAt =
      overrides.startAt instanceof Date ? overrides.startAt : futureNoon();
    return {
      id: 'appointment-id',
      applicationId: 'application-id',
      capabilityId: 'capability-id',
      providerMembershipId: 'provider-membership',
      customerMembershipId: 'customer-membership',
      startAt,
      endAt:
        overrides.endAt instanceof Date
          ? overrides.endAt
          : new Date(startAt.getTime() + 30 * 60_000),
      timezone: 'UTC',
      status: AppointmentStatus.PENDING,
      reason: null,
      notes: null,
      cancellationReason: null,
      cancelledBy: null,
      cancelledAt: null,
      version: 1,
      createdBy: 'actor-id',
      createdAt: new Date(),
      updatedAt: new Date(),
      ...overrides,
    };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    runtime.requireActive.mockResolvedValue({
      id: 'capability-id',
      config: {
        timezone: 'UTC',
        slotMinutes: 30,
        cancellationWindowMinutes: 120,
      },
      roleBindings: [
        {
          roleId: 'provider-role',
          scope: CapabilityAudienceScope.INITIATOR,
        },
        {
          roleId: 'customer-role',
          scope: CapabilityAudienceScope.PARTICIPANT,
        },
      ],
    });
    membershipFindFirst.mockResolvedValue({
      id: 'customer-membership',
      role: 'USER',
      roles: [{ roleId: 'customer-role' }],
    });
    membershipCount.mockResolvedValue(1);
    availabilityFindFirst.mockResolvedValue({ startMinute: 0 });
    availabilityFindMany.mockResolvedValue([]);
    appointmentFindFirst.mockResolvedValue(null);
    appointmentLookup.mockResolvedValue(null);
    appointmentFindMany.mockResolvedValue([]);
    applicationFindFirst.mockResolvedValue({ workspaceId: 'workspace-id' });
    queryRaw.mockImplementation((query: unknown) => {
      const sql = Array.isArray(query)
        ? query.join('')
        : query && typeof query === 'object' && 'sql' in query
          ? String(query.sql)
          : '';
      if (sql.includes('ApplicationMembership'))
        return Promise.resolve([
          { id: 'provider-membership' },
          { id: 'customer-membership' },
        ]);
      if (sql.includes('ApplicationRoleAssignment'))
        return Promise.resolve([{ roleId: 'provider-role' }]);
      return Promise.resolve([{ pg_advisory_xact_lock: null }]);
    });
    appointmentCreate.mockImplementation(
      ({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve(appointmentRecord(data)),
    );
    appointmentUpdateMany.mockResolvedValue({ count: 1 });
    appointmentFindUniqueOrThrow.mockResolvedValue(appointmentRecord());
    outboxCreate.mockResolvedValue({ id: 'outbox-id' });
    audit.mockResolvedValue({ id: 'audit-id' });
    event.mockResolvedValue({ id: 'event-id' });
  });

  it('books an available future slot under participant locks', async () => {
    await service.book('az', actor, 'application-id', {
      providerMembershipId: 'provider-membership',
      startAt: futureNoon().toISOString(),
      reason: 'Consultation',
    });

    expect(queryRaw).toHaveBeenCalledTimes(4);
    expect(appointmentCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        // Jest's asymmetric matcher is intentionally typed as `any`.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          applicationId: 'application-id',
          providerMembershipId: 'provider-membership',
          customerMembershipId: 'customer-membership',
        }),
      }),
    );
    expect(audit).toHaveBeenCalledWith(
      transactionClient,
      expect.objectContaining({
        action: 'APPLICATION_CAPABILITY_APPOINTMENT_REQUESTED',
        resourceId: 'appointment-id',
      }),
    );
    expect(event).toHaveBeenCalledWith(
      transactionClient,
      'application.capability.appointment.requested.v1',
      'CapabilityAppointment',
      'appointment-id',
      expect.objectContaining({ status: AppointmentStatus.PENDING }),
    );
  });

  it('rejects an overlapping provider or customer booking', async () => {
    appointmentFindFirst.mockResolvedValue({ id: 'existing-appointment' });

    try {
      await service.book('en', actor, 'application-id', {
        providerMembershipId: 'provider-membership',
        startAt: futureNoon().toISOString(),
      });
      throw new Error('Expected booking conflict');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'APPOINTMENT_TIME_CONFLICT',
      });
    }
    expect(appointmentCreate).not.toHaveBeenCalled();
  });

  it('rejects an ISO instant that jumps across a DST slot boundary', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2027-03-01T00:00:00.000Z'));
    runtime.requireActive.mockResolvedValue({
      id: 'capability-id',
      config: {
        timezone: 'America/New_York',
        slotMinutes: 30,
        cancellationWindowMinutes: 120,
      },
      roleBindings: [
        {
          roleId: 'provider-role',
          scope: CapabilityAudienceScope.INITIATOR,
        },
        {
          roleId: 'customer-role',
          scope: CapabilityAudienceScope.PARTICIPANT,
        },
      ],
    });

    try {
      await expect(
        service.book('en', actor, 'application-id', {
          providerMembershipId: 'provider-membership',
          // 01:30 EST + 30 real minutes becomes 03:00 EDT, not a 02:00 boundary.
          startAt: '2027-03-14T06:30:00.000Z',
        }),
      ).rejects.toMatchObject({
        response: { code: 'APPOINTMENT_SLOT_BOUNDARY_INVALID' },
      });
      expect(appointmentCreate).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('rechecks and locks provider eligibility inside the reservation transaction', async () => {
    queryRaw.mockImplementation((query: unknown) => {
      const sql = Array.isArray(query)
        ? query.join('')
        : query && typeof query === 'object' && 'sql' in query
          ? String(query.sql)
          : '';
      if (sql.includes('ApplicationMembership'))
        return Promise.resolve([
          { id: 'provider-membership' },
          { id: 'customer-membership' },
        ]);
      if (sql.includes('ApplicationRoleAssignment')) return Promise.resolve([]);
      return Promise.resolve([{ pg_advisory_xact_lock: null }]);
    });

    await expect(
      service.book('en', actor, 'application-id', {
        providerMembershipId: 'provider-membership',
        startAt: futureNoon().toISOString(),
      }),
    ).rejects.toMatchObject({
      response: { code: 'APPOINTMENT_PROVIDER_INVALID' },
    });
    expect(appointmentCreate).not.toHaveBeenCalled();
  });

  it('returns only generated provider slots without participant conflicts', async () => {
    const date = futureNoon().toISOString().slice(0, 10);
    availabilityFindMany.mockResolvedValue([
      { startMinute: 720, endMinute: 780 },
    ]);
    appointmentFindMany.mockResolvedValue([
      {
        startAt: new Date(`${date}T12:00:00.000Z`),
        endAt: new Date(`${date}T12:30:00.000Z`),
      },
    ]);

    await expect(
      service.slots('en', actor, 'application-id', {
        providerMembershipId: 'provider-membership',
        date,
      }),
    ).resolves.toMatchObject({
      data: {
        date,
        timezone: 'UTC',
        slotMinutes: 30,
        slots: [
          {
            startAt: `${date}T12:30:00.000Z`,
            endAt: `${date}T13:00:00.000Z`,
            startMinute: 750,
            endMinute: 780,
          },
        ],
      },
    });

    expect(appointmentFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        // Jest asymmetric matchers are intentionally typed as `any`.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        where: expect.objectContaining({
          applicationId: 'application-id',
          OR: [
            { providerMembershipId: 'provider-membership' },
            { customerMembershipId: 'customer-membership' },
          ],
        }),
      }),
    );
  });

  it('reschedules an active reservation and requires confirmation again', async () => {
    const current = appointmentRecord({
      status: AppointmentStatus.CONFIRMED,
      version: 4,
    });
    const newStart = futureNoon();
    newStart.setUTCHours(14, 0, 0, 0);
    const result = appointmentRecord({
      status: AppointmentStatus.PENDING,
      version: 5,
      startAt: newStart,
      endAt: new Date(newStart.getTime() + 30 * 60_000),
    });
    appointmentLookup.mockResolvedValue(current);
    appointmentFindUniqueOrThrow.mockResolvedValue(result);

    await service.reschedule('en', actor, 'application-id', 'appointment-id', {
      version: 4,
      startAt: newStart.toISOString(),
      reason: 'Patient request',
    });

    expect(appointmentUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        // Jest asymmetric matchers are intentionally typed as `any`.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        where: expect.objectContaining({
          id: 'appointment-id',
          version: 4,
          status: AppointmentStatus.CONFIRMED,
        }),
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          status: AppointmentStatus.PENDING,
          startAt: newStart,
        }),
      }),
    );
    expect(event).toHaveBeenCalledWith(
      transactionClient,
      'application.capability.appointment.rescheduled.v1',
      'CapabilityAppointment',
      'appointment-id',
      expect.objectContaining({
        oldStartAt: current.startAt.toISOString(),
        newStartAt: newStart.toISOString(),
        oldStatus: AppointmentStatus.CONFIRMED,
        newStatus: AppointmentStatus.PENDING,
      }),
    );
  });

  it('checks in a confirmed appointment only through the provider command', async () => {
    const startAt = new Date(Date.now() + 5 * 60_000);
    const current = appointmentRecord({
      status: AppointmentStatus.CONFIRMED,
      startAt,
      endAt: new Date(startAt.getTime() + 30 * 60_000),
    });
    membershipFindFirst.mockResolvedValue({
      id: 'provider-membership',
      role: 'USER',
      roles: [{ roleId: 'provider-role' }],
    });
    appointmentLookup.mockResolvedValue(current);
    appointmentFindUniqueOrThrow.mockResolvedValue(
      appointmentRecord({ ...current, status: AppointmentStatus.CHECKED_IN }),
    );

    await service.transition('en', actor, 'application-id', 'appointment-id', {
      version: 1,
      action: AppointmentTransitionAction.CHECK_IN,
    });

    expect(appointmentUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        // Jest asymmetric matchers are intentionally typed as `any`.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          status: AppointmentStatus.CHECKED_IN,
        }),
      }),
    );
    expect(audit).toHaveBeenCalledWith(
      transactionClient,
      expect.objectContaining({
        action: 'APPLICATION_CAPABILITY_APPOINTMENT_CHECK_IN',
      }),
    );
  });

  it('does not complete a confirmed appointment without check-in', async () => {
    appointmentLookup.mockResolvedValue(
      appointmentRecord({
        status: AppointmentStatus.CONFIRMED,
        startAt: new Date(Date.now() - 5 * 60_000),
        endAt: new Date(Date.now() + 25 * 60_000),
      }),
    );
    membershipFindFirst.mockResolvedValue({
      id: 'provider-membership',
      role: 'USER',
      roles: [{ roleId: 'provider-role' }],
    });

    await expect(
      service.transition('en', actor, 'application-id', 'appointment-id', {
        version: 1,
        action: AppointmentTransitionAction.COMPLETE,
      }),
    ).rejects.toMatchObject({
      response: { code: 'APPOINTMENT_TRANSITION_INVALID' },
    });
    expect(appointmentUpdateMany).not.toHaveBeenCalled();
  });

  it('keeps terminal appointment states immutable', async () => {
    appointmentLookup.mockResolvedValue(
      appointmentRecord({ status: AppointmentStatus.CANCELLED }),
    );

    await expect(
      service.transition('en', actor, 'application-id', 'appointment-id', {
        version: 1,
        action: AppointmentTransitionAction.CONFIRM,
      }),
    ).rejects.toMatchObject({
      response: { code: 'APPOINTMENT_TRANSITION_INVALID' },
    });
    expect(appointmentUpdateMany).not.toHaveBeenCalled();
  });
});
