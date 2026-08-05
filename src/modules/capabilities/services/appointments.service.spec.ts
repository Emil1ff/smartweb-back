import { ConflictException } from '@nestjs/common';
import { AppointmentStatus, CapabilityAudienceScope } from '@prisma/client';
import { AppointmentsService } from '@/modules/capabilities/services/appointments.service';

describe('AppointmentsService', () => {
  const runtime = { requireActive: jest.fn() };
  const membershipFindFirst = jest.fn();
  const membershipCount = jest.fn();
  const availabilityFindFirst = jest.fn();
  const appointmentFindFirst = jest.fn();
  const appointmentCreate = jest.fn();
  const queryRaw = jest.fn();
  const transactionClient = {
    $queryRaw: queryRaw,
    capabilityAppointment: {
      findFirst: appointmentFindFirst,
      create: appointmentCreate,
    },
  };
  const transaction = jest.fn(
    (callback: (client: typeof transactionClient) => Promise<unknown>) =>
      callback(transactionClient),
  );
  const prisma = {
    applicationMembership: {
      findFirst: membershipFindFirst,
      count: membershipCount,
    },
    capabilityAppointmentAvailability: { findFirst: availabilityFindFirst },
    $transaction: transaction,
  };
  const service = new AppointmentsService(prisma as never, runtime as never);
  const actor = { id: 'actor-id', isRoot: false } as never;

  const futureNoon = () => {
    const date = new Date(Date.now() + 7 * 24 * 60 * 60_000);
    date.setUTCHours(12, 0, 0, 0);
    return date;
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
    appointmentFindFirst.mockResolvedValue(null);
    queryRaw.mockResolvedValue([{ pg_advisory_xact_lock: null }]);
    appointmentCreate.mockResolvedValue({
      id: 'appointment-id',
      status: AppointmentStatus.PENDING,
    });
  });

  it('books an available future slot under participant locks', async () => {
    await service.book('az', actor, 'application-id', {
      providerMembershipId: 'provider-membership',
      startAt: futureNoon().toISOString(),
      reason: 'Consultation',
    });

    expect(queryRaw).toHaveBeenCalledTimes(2);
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
});
