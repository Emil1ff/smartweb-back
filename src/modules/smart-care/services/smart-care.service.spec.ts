import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  ApplicationMembershipStatus,
  CareTeamAssignmentRole,
  CareTeamAssignmentStatus,
  Prisma,
  SmartCareProfileStatus,
} from '@prisma/client';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { SmartCareService } from '@/modules/smart-care/services/smart-care.service';

describe('SmartCareService', () => {
  const applicationId = 'application-id';
  const workspaceId = 'workspace-id';
  const membershipId = 'membership-id';
  const actor = {
    id: 'actor-id',
    isRoot: false,
  } as AuthenticatedUser;
  const now = new Date('2026-10-18T10:00:00.000Z');

  const patientFindUnique = jest.fn();
  const patientFindMany = jest.fn();
  const patientFindFirst = jest.fn();
  const patientCreate = jest.fn();
  const patientUpdateMany = jest.fn();
  const patientFindUniqueOrThrow = jest.fn();
  const practitionerFindUnique = jest.fn();
  const practitionerFindMany = jest.fn();
  const practitionerFindFirst = jest.fn();
  const practitionerCreate = jest.fn();
  const practitionerUpdateMany = jest.fn();
  const practitionerFindUniqueOrThrow = jest.fn();
  const assignmentFindMany = jest.fn();
  const assignmentFindFirst = jest.fn();
  const assignmentCreate = jest.fn();
  const assignmentUpdateMany = jest.fn();
  const assignmentFindUniqueOrThrow = jest.fn();
  const membershipFindFirst = jest.fn();
  const audit = jest.fn();
  const event = jest.fn();
  const lockPatientMutation = jest.fn();
  const lockPractitionerMutation = jest.fn();
  const lockCareDecision = jest.fn();
  const requireProfiles = jest.fn();

  const patient = {
    id: 'patient-profile-id',
    applicationId,
    membershipId,
    medicalRecordNumber: 'PAT-001',
    status: SmartCareProfileStatus.ACTIVE,
    version: 1,
    createdBy: actor.id,
    updatedBy: actor.id,
    createdAt: now,
    updatedAt: now,
  };
  const practitioner = {
    id: 'practitioner-profile-id',
    applicationId,
    membershipId: 'practitioner-membership-id',
    practitionerNumber: 'PRC-001',
    licenseNumber: 'LIC-001',
    specialty: 'Cardiology',
    status: SmartCareProfileStatus.ACTIVE,
    version: 1,
    createdBy: actor.id,
    updatedBy: actor.id,
    createdAt: now,
    updatedAt: now,
  };
  const assignment = {
    id: 'assignment-id',
    applicationId,
    patientProfileId: patient.id,
    practitionerProfileId: practitioner.id,
    role: CareTeamAssignmentRole.PRIMARY,
    status: CareTeamAssignmentStatus.ACTIVE,
    startsAt: new Date('2026-10-01T00:00:00.000Z'),
    endedAt: null,
    endReason: null,
    version: 1,
    createdBy: actor.id,
    updatedBy: actor.id,
    endedBy: null,
    createdAt: now,
    updatedAt: now,
  };
  const assignmentWithMembers = {
    ...assignment,
    patient: { membershipId: patient.membershipId },
    practitioner: { membershipId: practitioner.membershipId },
  };

  const tx = {
    patientProfile: {
      findFirst: patientFindFirst,
      create: patientCreate,
      updateMany: patientUpdateMany,
      findUniqueOrThrow: patientFindUniqueOrThrow,
    },
    practitionerProfile: {
      findFirst: practitionerFindFirst,
      create: practitionerCreate,
      updateMany: practitionerUpdateMany,
      findUniqueOrThrow: practitionerFindUniqueOrThrow,
    },
    careTeamAssignment: {
      findFirst: assignmentFindFirst,
      create: assignmentCreate,
      updateMany: assignmentUpdateMany,
      findUniqueOrThrow: assignmentFindUniqueOrThrow,
    },
    applicationMembership: { findFirst: membershipFindFirst },
  };
  const transaction = jest.fn(
    (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
  );
  const prisma = {
    patientProfile: {
      findUnique: patientFindUnique,
      findMany: patientFindMany,
    },
    practitionerProfile: {
      findUnique: practitionerFindUnique,
      findMany: practitionerFindMany,
    },
    careTeamAssignment: { findMany: assignmentFindMany },
    $transaction: transaction,
  };
  const requireOwner = jest.fn();
  const runtimeResolve = jest.fn();
  const service = new SmartCareService(
    prisma as never,
    { requireOwner } as never,
    { resolve: runtimeResolve } as never,
    { audit, event } as never,
    {
      lockPatientMutation,
      lockPractitionerMutation,
      lockCareDecision,
      requireProfiles,
    } as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    requireOwner.mockResolvedValue({ id: applicationId, workspaceId });
    runtimeResolve.mockResolvedValue({
      membership: {
        id: membershipId,
        userId: actor.id,
        status: ApplicationMembershipStatus.ACTIVE,
      },
    });
    patientFindUnique.mockResolvedValue(patient);
    practitionerFindUnique.mockResolvedValue(null);
    patientFindMany.mockResolvedValue([patient]);
    practitionerFindMany.mockResolvedValue([practitioner]);
    assignmentFindMany.mockResolvedValue([assignment]);
    membershipFindFirst.mockResolvedValue({ id: membershipId });
    patientCreate.mockResolvedValue(patient);
    patientUpdateMany.mockResolvedValue({ count: 1 });
    patientFindUniqueOrThrow.mockResolvedValue(patient);
    practitionerCreate.mockResolvedValue(practitioner);
    practitionerUpdateMany.mockResolvedValue({ count: 1 });
    practitionerFindUniqueOrThrow.mockResolvedValue(practitioner);
    patientFindFirst.mockResolvedValue({
      id: patient.id,
      membershipId: patient.membershipId,
    });
    practitionerFindFirst.mockResolvedValue({
      id: practitioner.id,
      membershipId: practitioner.membershipId,
    });
    assignmentFindFirst.mockResolvedValue(assignmentWithMembers);
    assignmentCreate.mockResolvedValue(assignment);
    assignmentUpdateMany.mockResolvedValue({ count: 1 });
    assignmentFindUniqueOrThrow.mockResolvedValue({
      ...assignment,
      status: CareTeamAssignmentStatus.ENDED,
      endedAt: new Date('2026-10-18T09:00:00.000Z'),
      endReason: 'Care transferred',
      endedBy: actor.id,
      version: 2,
    });
    audit.mockResolvedValue(undefined);
    event.mockResolvedValue(undefined);
    lockPatientMutation.mockResolvedValue(undefined);
    lockPractitionerMutation.mockResolvedValue(undefined);
    lockCareDecision.mockResolvedValue(undefined);
    requireProfiles.mockResolvedValue({ patient, practitioner });
  });

  it('requires an active application membership before exposing identity data', async () => {
    runtimeResolve.mockResolvedValue({ membership: undefined });

    await expect(service.me('en', actor, applicationId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.me('en', actor, applicationId)).rejects.toMatchObject({
      response: { code: 'SMARTCARE_MEMBERSHIP_REQUIRED' },
    });
    expect(patientFindUnique).not.toHaveBeenCalled();
    expect(assignmentFindMany).not.toHaveBeenCalled();
  });

  it('returns only profiles and care-team rows tied to the current member', async () => {
    await expect(service.me('az', actor, applicationId)).resolves.toMatchObject(
      {
        success: true,
        data: {
          patientProfile: patient,
          practitionerProfile: null,
          careTeam: [assignment],
        },
      },
    );

    expect(patientFindUnique).toHaveBeenCalledWith({
      where: { applicationId_membershipId: { applicationId, membershipId } },
    });
    expect(practitionerFindUnique).toHaveBeenCalledWith({
      where: { applicationId_membershipId: { applicationId, membershipId } },
    });
    expect(assignmentFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          applicationId,
          OR: [{ patientProfileId: patient.id }],
        },
      }),
    );
  });

  it('returns an empty care team without issuing an ambiguous empty-OR query', async () => {
    patientFindUnique.mockResolvedValue(null);
    practitionerFindUnique.mockResolvedValue(null);

    await expect(service.me('en', actor, applicationId)).resolves.toMatchObject(
      {
        data: { patientProfile: null, practitionerProfile: null, careTeam: [] },
      },
    );
    expect(assignmentFindMany).not.toHaveBeenCalled();
  });

  it('keeps the owner directory queries inside the requested application', async () => {
    await service.directory('en', actor, applicationId);

    expect(requireOwner).toHaveBeenCalledWith(actor, applicationId);
    expect(patientFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { applicationId },
        include: {
          membership: {
            select: {
              id: true,
              userId: true,
              status: true,
              user: {
                select: {
                  username: true,
                  isActive: true,
                  profile: {
                    select: {
                      firstName: true,
                      lastName: true,
                      avatar: true,
                    },
                  },
                },
              },
            },
          },
        },
      }),
    );
    expect(practitionerFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { applicationId } }),
    );
    expect(assignmentFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { applicationId } }),
    );
  });

  it('creates a normalized patient identity and records audit and outbox atomically', async () => {
    await service.upsertPatient('en', actor, applicationId, membershipId, {
      version: 0,
      medicalRecordNumber: ' pat-001 ',
    });

    expect(membershipFindFirst).toHaveBeenCalledWith({
      where: {
        id: membershipId,
        applicationId,
        status: ApplicationMembershipStatus.ACTIVE,
        deletedAt: null,
        user: { isActive: true, deletedAt: null },
      },
      select: { id: true },
    });
    expect(lockPatientMutation).toHaveBeenCalledWith(
      tx,
      applicationId,
      membershipId,
    );
    expect(patientCreate).toHaveBeenCalledWith({
      data: {
        applicationId,
        membershipId,
        medicalRecordNumber: 'PAT-001',
        status: SmartCareProfileStatus.ACTIVE,
        createdBy: actor.id,
        updatedBy: actor.id,
      },
    });
    expect(audit).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        workspaceId,
        applicationId,
        action: 'SMARTCARE_PATIENT_PROFILE_UPSERTED',
        resourceId: patient.id,
      }),
    );
    expect(event).toHaveBeenCalledWith(
      tx,
      'smartcare.patient-profile.upserted.v1',
      'PatientProfile',
      patient.id,
      expect.objectContaining({ applicationId, membershipId }),
    );
  });

  it('rejects a cross-application, inactive, or deleted member before profile creation', async () => {
    membershipFindFirst.mockResolvedValue(null);

    await expect(
      service.upsertPatient('en', actor, applicationId, 'foreign-member', {
        version: 0,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.upsertPatient('en', actor, applicationId, 'foreign-member', {
        version: 0,
      }),
    ).rejects.toMatchObject({
      response: { code: 'SMARTCARE_MEMBERSHIP_SCOPE_INVALID' },
    });
    expect(patientCreate).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it('fails a stale patient update without emitting side effects', async () => {
    patientUpdateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.upsertPatient('en', actor, applicationId, membershipId, {
        version: 3,
        status: SmartCareProfileStatus.SUSPENDED,
      }),
    ).rejects.toMatchObject({
      response: { code: 'SMARTCARE_PATIENT_VERSION_CONFLICT' },
    });
    expect(patientFindUniqueOrThrow).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
    expect(event).not.toHaveBeenCalled();
  });

  it('normalizes practitioner fields and applies optimistic versioning', async () => {
    await service.upsertPractitioner(
      'en',
      actor,
      applicationId,
      practitioner.membershipId,
      {
        version: 1,
        practitionerNumber: ' prc-009 ',
        licenseNumber: ' lic-009 ',
        specialty: '  Neurology  ',
      },
    );

    expect(practitionerUpdateMany).toHaveBeenCalledWith({
      where: {
        applicationId,
        membershipId: practitioner.membershipId,
        version: 1,
      },
      data: {
        practitionerNumber: 'PRC-009',
        licenseNumber: 'LIC-009',
        specialty: 'Neurology',
        updatedBy: actor.id,
        version: { increment: 1 },
      },
    });
    expect(lockPractitionerMutation).toHaveBeenCalledWith(
      tx,
      applicationId,
      practitioner.membershipId,
    );
  });

  it('maps the active-assignment partial unique constraint to a stable conflict', async () => {
    assignmentCreate.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('duplicate assignment', {
        code: 'P2002',
        clientVersion: '7.10.1',
      }),
    );

    await expect(
      service.assign('en', actor, applicationId, {
        patientProfileId: patient.id,
        practitionerProfileId: practitioner.id,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service.assign('en', actor, applicationId, {
        patientProfileId: patient.id,
        practitionerProfileId: practitioner.id,
      }),
    ).rejects.toMatchObject({
      response: { code: 'SMARTCARE_ACTIVE_ASSIGNMENT_EXISTS' },
    });
  });

  it('rejects inactive or cross-application profiles before care-team assignment', async () => {
    practitionerFindFirst.mockResolvedValue(null);

    await expect(
      service.assign('en', actor, applicationId, {
        patientProfileId: patient.id,
        practitionerProfileId: 'foreign-practitioner-profile',
      }),
    ).rejects.toMatchObject({
      response: { code: 'SMARTCARE_PROFILE_SCOPE_INVALID' },
    });
    expect(patientFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        // Jest's asymmetric matcher is intentionally typed as `any`.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        where: expect.objectContaining({ applicationId, id: patient.id }),
      }),
    );
    expect(assignmentCreate).not.toHaveBeenCalled();
  });

  it('rejects a member assigned as their own care practitioner', async () => {
    practitionerFindFirst.mockResolvedValue({
      id: practitioner.id,
      membershipId: patient.membershipId,
    });

    await expect(
      service.assign('en', actor, applicationId, {
        patientProfileId: patient.id,
        practitionerProfileId: practitioner.id,
      }),
    ).rejects.toMatchObject({
      response: { code: 'SMARTCARE_SELF_CARE_ASSIGNMENT_FORBIDDEN' },
    });
    expect(lockCareDecision).not.toHaveBeenCalled();
    expect(assignmentCreate).not.toHaveBeenCalled();
  });

  it('creates a scoped assignment and emits its domain mutation in one transaction', async () => {
    const startsAt = '2026-10-20T09:00:00.000Z';

    await service.assign('en', actor, applicationId, {
      patientProfileId: patient.id,
      practitionerProfileId: practitioner.id,
      role: CareTeamAssignmentRole.CONSULTING,
      startsAt,
    });

    expect(assignmentCreate).toHaveBeenCalledWith({
      data: {
        applicationId,
        patientProfileId: patient.id,
        practitionerProfileId: practitioner.id,
        role: CareTeamAssignmentRole.CONSULTING,
        startsAt: new Date(startsAt),
        createdBy: actor.id,
        updatedBy: actor.id,
      },
    });
    expect(lockCareDecision).toHaveBeenCalledWith(
      tx,
      applicationId,
      patient.membershipId,
      practitioner.membershipId,
    );
    expect(requireProfiles).toHaveBeenCalledWith(
      applicationId,
      patient.membershipId,
      practitioner.membershipId,
      tx,
    );
    expect(event).toHaveBeenCalledWith(
      tx,
      'smartcare.care-team.assigned.v1',
      'CareTeamAssignment',
      assignment.id,
      expect.objectContaining({
        patientProfileId: patient.id,
        practitionerProfileId: practitioner.id,
      }),
    );
  });

  it('does not reveal whether a foreign-application assignment exists', async () => {
    assignmentFindFirst.mockResolvedValue(null);

    await expect(
      service.endAssignment(
        'en',
        actor,
        applicationId,
        'foreign-assignment-id',
        { version: 1 },
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(assignmentFindFirst).toHaveBeenCalledWith({
      where: { id: 'foreign-assignment-id', applicationId },
      include: {
        patient: { select: { membershipId: true } },
        practitioner: { select: { membershipId: true } },
      },
    });
    expect(assignmentUpdateMany).not.toHaveBeenCalled();
  });

  it('rejects an assignment end outside its valid interval', async () => {
    await expect(
      service.endAssignment('en', actor, applicationId, assignment.id, {
        version: 1,
        endedAt: '2026-09-30T23:59:59.000Z',
      }),
    ).rejects.toMatchObject({
      response: { code: 'SMARTCARE_ASSIGNMENT_END_INVALID' },
    });
    expect(assignmentUpdateMany).not.toHaveBeenCalled();
  });

  it('ends an active assignment with version, status and tenant guards', async () => {
    jest.useFakeTimers().setSystemTime(now);
    try {
      await service.endAssignment('en', actor, applicationId, assignment.id, {
        version: 1,
        endedAt: '2026-10-18T09:00:00.000Z',
        reason: ' Care transferred ',
      });
    } finally {
      jest.useRealTimers();
    }

    expect(assignmentUpdateMany).toHaveBeenCalledWith({
      where: {
        id: assignment.id,
        applicationId,
        version: 1,
        status: CareTeamAssignmentStatus.ACTIVE,
        endedAt: null,
      },
      data: {
        status: CareTeamAssignmentStatus.ENDED,
        endedAt: new Date('2026-10-18T09:00:00.000Z'),
        endReason: 'Care transferred',
        endedBy: actor.id,
        updatedBy: actor.id,
        version: { increment: 1 },
      },
    });
    expect(lockCareDecision).toHaveBeenCalledWith(
      tx,
      applicationId,
      patient.membershipId,
      practitioner.membershipId,
    );
    expect(audit).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'SMARTCARE_CARE_TEAM_ENDED',
        resourceId: assignment.id,
      }),
    );
  });

  it('cancels a future assignment as an empty half-open interval', async () => {
    const startsAt = new Date('2026-10-20T09:00:00.000Z');
    assignmentFindFirst.mockResolvedValue({
      ...assignmentWithMembers,
      startsAt,
    });
    assignmentFindUniqueOrThrow.mockResolvedValue({
      ...assignment,
      status: CareTeamAssignmentStatus.ENDED,
      startsAt,
      endedAt: startsAt,
      version: 2,
    });
    jest.useFakeTimers().setSystemTime(now);
    try {
      await service.endAssignment('en', actor, applicationId, assignment.id, {
        version: 1,
        reason: 'No longer required',
      });
    } finally {
      jest.useRealTimers();
    }

    expect(assignmentUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        // Jest's asymmetric matcher is intentionally typed as `any`.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data: expect.objectContaining({
          status: CareTeamAssignmentStatus.ENDED,
          endedAt: startsAt,
          endReason: 'No longer required',
        }),
      }),
    );
    expect(event).toHaveBeenCalledWith(
      tx,
      'smartcare.care-team.ended.v1',
      'CareTeamAssignment',
      assignment.id,
      expect.objectContaining({ cancelledBeforeStart: true }),
    );
  });

  it('fails a stale assignment end without writing audit or event rows', async () => {
    assignmentUpdateMany.mockResolvedValue({ count: 0 });
    jest.useFakeTimers().setSystemTime(now);
    try {
      await expect(
        service.endAssignment('en', actor, applicationId, assignment.id, {
          version: 7,
          endedAt: '2026-10-18T09:00:00.000Z',
        }),
      ).rejects.toMatchObject({
        response: { code: 'SMARTCARE_ASSIGNMENT_VERSION_CONFLICT' },
      });
    } finally {
      jest.useRealTimers();
    }
    expect(assignmentFindUniqueOrThrow).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
    expect(event).not.toHaveBeenCalled();
  });
});
