import { AppointmentsProvider } from '@/modules/capabilities/providers/appointments.provider';

describe('AppointmentsProvider', () => {
  const registry = { registerProvider: jest.fn() };
  const provider = new AppointmentsProvider(registry as never);

  it('validates timezone and scheduling limits', () => {
    expect(
      provider.validateConfig({
        timezone: 'Asia/Baku',
        slotMinutes: 30,
        cancellationWindowMinutes: 120,
      }),
    ).toEqual([]);
    expect(
      provider
        .validateConfig({
          timezone: 'Invalid/Timezone',
          slotMinutes: 5,
          cancellationWindowMinutes: -1,
          checkInEarlyMinutes: -1,
          checkInLateMinutes: 1441,
        })
        .map(({ code }) => code),
    ).toEqual([
      'CAPABILITY_APPOINTMENT_TIMEZONE_INVALID',
      'CAPABILITY_APPOINTMENT_SLOT_INVALID',
      'CAPABILITY_APPOINTMENT_CANCELLATION_WINDOW_INVALID',
      'CAPABILITY_APPOINTMENT_CHECK_IN_EARLY_INVALID',
      'CAPABILITY_APPOINTMENT_CHECK_IN_LATE_INVALID',
    ]);
  });

  it('accepts only an explicit boolean care-relationship opt-in', () => {
    const validConfig = {
      timezone: 'UTC',
      slotMinutes: 30,
      cancellationWindowMinutes: 120,
    };
    expect(
      provider.validateConfig({
        ...validConfig,
        requireCareRelationship: true,
      }),
    ).toEqual([]);
    expect(
      provider.validateConfig({
        ...validConfig,
        requireCareRelationship: false,
      }),
    ).toEqual([]);
    expect(
      provider
        .validateConfig({
          ...validConfig,
          requireCareRelationship: 'true',
        })
        .map(({ code }) => code),
    ).toContain('CAPABILITY_APPOINTMENT_CARE_RELATIONSHIP_INVALID');
  });

  it('requires separate provider and customer role scopes', () => {
    expect(
      provider.validateEligibility({
        applicationId: 'application-id',
        config: {},
        panelIds: [],
        roleBindings: [
          { roleId: 'provider-role', scope: 'INITIATOR' },
          { roleId: 'customer-role', scope: 'PARTICIPANT' },
        ],
      }),
    ).toEqual([]);
    expect(
      provider
        .validateEligibility({
          applicationId: 'application-id',
          config: {},
          panelIds: [],
          roleBindings: [
            { roleId: 'same-role', scope: 'INITIATOR' },
            { roleId: 'same-role', scope: 'PARTICIPANT' },
          ],
        })
        .map(({ code }) => code),
    ).toContain('CAPABILITY_APPOINTMENT_ROLE_SCOPE_CONFLICT');
  });

  it('exposes only non-secret native runtime metadata', () => {
    expect(
      provider.manifest({
        applicationId: 'app-id',
        installationId: 'installation-id',
        actorId: 'actor-id',
        config: {
          timezone: 'Asia/Baku',
          slotMinutes: 45,
          cancellationWindowMinutes: 180,
          checkInEarlyMinutes: 20,
          checkInLateMinutes: 45,
        },
      }),
    ).toMatchObject({
      provider: 'smartweb.native.appointments',
      timezone: 'Asia/Baku',
      slotMinutes: 45,
      cancellationWindowMinutes: 180,
      checkInEarlyMinutes: 20,
      checkInLateMinutes: 45,
      requireCareRelationship: false,
      preventsParticipantOverlap: true,
    });
  });

  it('publishes strict care authorization only when explicitly enabled', () => {
    expect(
      provider.manifest({
        applicationId: 'app-id',
        installationId: 'installation-id',
        actorId: 'actor-id',
        config: { requireCareRelationship: true },
      }),
    ).toMatchObject({ requireCareRelationship: true });

    expect(
      provider.manifest({
        applicationId: 'app-id',
        installationId: 'installation-id',
        actorId: 'actor-id',
        config: { requireCareRelationship: 1 },
      }),
    ).toMatchObject({ requireCareRelationship: false });
  });
});
