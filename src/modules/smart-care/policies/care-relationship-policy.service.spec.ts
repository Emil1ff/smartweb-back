import { ConflictException, ForbiddenException } from '@nestjs/common';
import {
  ApplicationMembershipStatus,
  CareTeamAssignmentStatus,
  SmartCareProfileStatus,
} from '@prisma/client';
import { CareRelationshipPolicyService } from '@/modules/smart-care/policies/care-relationship-policy.service';

describe('CareRelationshipPolicyService', () => {
  const patientFindFirst = jest.fn();
  const practitionerFindFirst = jest.fn();
  const assignmentFindFirst = jest.fn();
  const assignmentFindMany = jest.fn();
  const queryRaw = jest.fn();
  const prisma = {
    $queryRaw: queryRaw,
    patientProfile: { findFirst: patientFindFirst },
    practitionerProfile: { findFirst: practitionerFindFirst },
    careTeamAssignment: {
      findFirst: assignmentFindFirst,
      findMany: assignmentFindMany,
    },
  };
  const policy = new CareRelationshipPolicyService(prisma as never);
  const effectiveAt = new Date('2026-10-20T09:00:00.000Z');

  beforeEach(() => {
    jest.clearAllMocks();
    patientFindFirst.mockResolvedValue({
      id: 'patient-profile-id',
      membershipId: 'patient-membership-id',
    });
    practitionerFindFirst.mockResolvedValue({
      id: 'practitioner-profile-id',
      membershipId: 'practitioner-membership-id',
    });
    assignmentFindFirst.mockResolvedValue({ id: 'assignment-id' });
    assignmentFindMany.mockResolvedValue([]);
    queryRaw.mockResolvedValue([{ locked: true }]);
  });

  it('uses an exact true value as the only strict-policy opt-in', () => {
    expect(policy.required({ requireCareRelationship: true })).toBe(true);
    expect(policy.required({ requireCareRelationship: false })).toBe(false);
    expect(policy.required({ requireCareRelationship: 'true' })).toBe(false);
    expect(policy.required([])).toBe(false);
    expect(policy.required(null)).toBe(false);
  });

  it('requires an application-scoped active practitioner and active principal', async () => {
    await expect(
      policy.requirePractitioner(
        'application-id',
        'practitioner-membership-id',
      ),
    ).resolves.toEqual({
      id: 'practitioner-profile-id',
      membershipId: 'practitioner-membership-id',
    });

    expect(practitionerFindFirst).toHaveBeenCalledWith({
      where: {
        applicationId: 'application-id',
        membershipId: 'practitioner-membership-id',
        status: SmartCareProfileStatus.ACTIVE,
        membership: {
          status: ApplicationMembershipStatus.ACTIVE,
          deletedAt: null,
          user: { isActive: true, deletedAt: null },
        },
      },
      select: { id: true, membershipId: true },
    });
  });

  it('fails closed when the practitioner identity is absent or suspended', async () => {
    practitionerFindFirst.mockResolvedValue(null);

    await expect(
      policy.requirePractitioner(
        'application-id',
        'practitioner-membership-id',
      ),
    ).rejects.toMatchObject({
      response: { code: 'SMARTCARE_PRACTITIONER_PROFILE_REQUIRED' },
    });
    await expect(
      policy.requirePractitioner(
        'application-id',
        'practitioner-membership-id',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('requires an application-scoped active patient and active principal', async () => {
    await policy.requirePatient('application-id', 'patient-membership-id');

    expect(patientFindFirst).toHaveBeenCalledWith({
      where: {
        applicationId: 'application-id',
        membershipId: 'patient-membership-id',
        status: SmartCareProfileStatus.ACTIVE,
        membership: {
          status: ApplicationMembershipStatus.ACTIVE,
          deletedAt: null,
          user: { isActive: true, deletedAt: null },
        },
      },
      select: { id: true, membershipId: true },
    });
  });

  it('fails closed when the patient identity is absent or suspended', async () => {
    patientFindFirst.mockResolvedValue(null);

    await expect(
      policy.requirePatient('application-id', 'patient-membership-id'),
    ).rejects.toMatchObject({
      response: { code: 'SMARTCARE_PATIENT_PROFILE_REQUIRED' },
    });
  });

  it('resolves only an assignment effective for the requested instant', async () => {
    await expect(
      policy.requireRelationship(
        'application-id',
        'patient-membership-id',
        'practitioner-membership-id',
        effectiveAt,
      ),
    ).resolves.toEqual({
      patientProfileId: 'patient-profile-id',
      practitionerProfileId: 'practitioner-profile-id',
      assignmentId: 'assignment-id',
    });

    expect(assignmentFindFirst).toHaveBeenCalledWith({
      where: {
        applicationId: 'application-id',
        patientProfileId: 'patient-profile-id',
        practitionerProfileId: 'practitioner-profile-id',
        startsAt: { lte: effectiveAt },
        OR: [{ endedAt: null }, { endedAt: { gt: effectiveAt } }],
      },
      select: { id: true },
      orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
    });
  });

  it('serializes strict decisions on deterministic profile and relationship keys', async () => {
    await policy.requireRelationship(
      'application-id',
      'patient-membership-id',
      'practitioner-membership-id',
      effectiveAt,
      prisma as never,
      true,
    );

    expect(queryRaw).toHaveBeenCalledTimes(3);
    const lockCalls = queryRaw.mock.calls as unknown[][];
    expect(lockCalls.map(([, key]) => key)).toEqual([
      'application-id:smartcare:patient:patient-membership-id',
      'application-id:smartcare:practitioner:practitioner-membership-id',
      'application-id:smartcare:relationship:patient-membership-id:practitioner-membership-id',
    ]);
    expect(queryRaw.mock.invocationCallOrder[2]).toBeLessThan(
      patientFindFirst.mock.invocationCallOrder[0],
    );
    expect(queryRaw.mock.invocationCallOrder[2]).toBeLessThan(
      practitionerFindFirst.mock.invocationCallOrder[0],
    );
  });

  it('uses the supplied transaction client for the complete authorization read', async () => {
    const client = {
      patientProfile: { findFirst: jest.fn(patientFindFirst) },
      practitionerProfile: { findFirst: jest.fn(practitionerFindFirst) },
      $queryRaw: jest.fn(),
      careTeamAssignment: {
        findFirst: jest.fn(assignmentFindFirst),
        findMany: jest.fn(assignmentFindMany),
      },
    };

    await policy.requireRelationship(
      'application-id',
      'patient-membership-id',
      'practitioner-membership-id',
      effectiveAt,
      client as never,
    );

    expect(client.patientProfile.findFirst).toHaveBeenCalledTimes(1);
    expect(client.practitionerProfile.findFirst).toHaveBeenCalledTimes(1);
    expect(client.careTeamAssignment.findFirst).toHaveBeenCalledTimes(1);
    expect(patientFindFirst).toHaveBeenCalledTimes(1);
    expect(practitionerFindFirst).toHaveBeenCalledTimes(1);
    expect(assignmentFindFirst).toHaveBeenCalledTimes(1);
  });

  it('denies an unrelated patient and practitioner pair', async () => {
    assignmentFindFirst.mockResolvedValue(null);

    await expect(
      policy.requireRelationship(
        'application-id',
        'patient-membership-id',
        'practitioner-membership-id',
        effectiveAt,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      policy.requireRelationship(
        'application-id',
        'patient-membership-id',
        'practitioner-membership-id',
        effectiveAt,
      ),
    ).rejects.toMatchObject({
      response: { code: 'SMARTCARE_CARE_RELATIONSHIP_REQUIRED' },
    });
  });

  it('authorizes historical half-open intervals independently of current status', async () => {
    const morning = new Date('2026-10-20T09:00:00.000Z');
    const noon = new Date('2026-10-20T12:00:00.000Z');
    const afternoon = new Date('2026-10-20T15:00:00.000Z');
    assignmentFindMany.mockResolvedValue([
      {
        id: 'ended-assignment-id',
        startsAt: new Date('2026-10-20T10:00:00.000Z'),
        endedAt: new Date('2026-10-20T14:00:00.000Z'),
      },
    ]);

    const relationships = await policy.requireRelationshipsAt(
      'application-id',
      'patient-membership-id',
      'practitioner-membership-id',
      [morning, noon, afternoon],
    );

    expect([...relationships.keys()]).toEqual([noon.getTime()]);
    expect(relationships.get(noon.getTime())).toMatchObject({
      assignmentId: 'ended-assignment-id',
    });
    expect(assignmentFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        // Jest's asymmetric matcher is intentionally typed as `any`.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        where: expect.objectContaining({
          startsAt: { lte: afternoon },
          OR: [{ endedAt: null }, { endedAt: { gt: morning } }],
        }),
      }),
    );
  });

  it('never authorizes a zero-length cancelled future assignment', async () => {
    const startsAt = new Date('2026-10-20T10:00:00.000Z');
    assignmentFindMany.mockResolvedValue([
      {
        id: 'cancelled-assignment-id',
        startsAt,
        endedAt: startsAt,
      },
    ]);

    await expect(
      policy.requireRelationshipsAt(
        'application-id',
        'patient-membership-id',
        'practitioner-membership-id',
        [startsAt],
      ),
    ).rejects.toMatchObject({
      response: { code: 'SMARTCARE_CARE_RELATIONSHIP_REQUIRED' },
    });
  });

  it('returns a stable de-duplicated set of current or future practitioners', async () => {
    assignmentFindMany.mockResolvedValue([
      { practitioner: { membershipId: 'practitioner-b' } },
      { practitioner: { membershipId: 'practitioner-a' } },
      { practitioner: { membershipId: 'practitioner-b' } },
    ]);

    await expect(
      policy.currentOrFuturePractitionerMembershipIdsForPatient(
        'application-id',
        'patient-membership-id',
      ),
    ).resolves.toEqual(['practitioner-b', 'practitioner-a']);

    expect(assignmentFindMany).toHaveBeenCalledWith({
      where: {
        applicationId: 'application-id',
        patientProfileId: 'patient-profile-id',
        status: CareTeamAssignmentStatus.ACTIVE,
        endedAt: null,
        practitioner: {
          status: SmartCareProfileStatus.ACTIVE,
          membership: {
            status: ApplicationMembershipStatus.ACTIVE,
            deletedAt: null,
            user: { isActive: true, deletedAt: null },
          },
        },
      },
      select: { practitioner: { select: { membershipId: true } } },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    });
  });
});
