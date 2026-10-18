import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  ApplicationMembershipStatus,
  CareTeamAssignmentStatus,
  Prisma,
  SmartCareProfileStatus,
} from '@prisma/client';
import { PrismaService } from '@/database/prisma.service';

type CareClient = Pick<
  Prisma.TransactionClient,
  '$queryRaw' | 'patientProfile' | 'practitionerProfile' | 'careTeamAssignment'
>;

export type CareRelationship = {
  patientProfileId: string;
  practitionerProfileId: string;
  assignmentId: string;
};

type CareProfiles = {
  patient: { id: string; membershipId: string };
  practitioner: { id: string; membershipId: string };
};

@Injectable()
export class CareRelationshipPolicyService {
  constructor(private readonly prisma: PrismaService) {}

  required(config: Prisma.JsonValue | Record<string, unknown>): boolean {
    return Boolean(
      config &&
      typeof config === 'object' &&
      !Array.isArray(config) &&
      config.requireCareRelationship === true,
    );
  }

  async requirePractitioner(
    applicationId: string,
    membershipId: string,
    client: CareClient = this.prisma,
    lock = false,
  ) {
    if (lock)
      await this.lockKeys(client, [
        this.patientOrPractitionerKey(
          applicationId,
          'practitioner',
          membershipId,
        ),
      ]);
    const profile = await client.practitionerProfile.findFirst({
      where: {
        applicationId,
        membershipId,
        status: SmartCareProfileStatus.ACTIVE,
        membership: {
          status: ApplicationMembershipStatus.ACTIVE,
          deletedAt: null,
          user: { isActive: true, deletedAt: null },
        },
      },
      select: { id: true, membershipId: true },
    });
    if (!profile)
      throw new ConflictException({
        code: 'SMARTCARE_PRACTITIONER_PROFILE_REQUIRED',
        message: 'An active practitioner profile is required.',
      });
    return profile;
  }

  async requirePatient(
    applicationId: string,
    membershipId: string,
    client: CareClient = this.prisma,
    lock = false,
  ) {
    if (lock)
      await this.lockKeys(client, [
        this.patientOrPractitionerKey(applicationId, 'patient', membershipId),
      ]);
    const profile = await client.patientProfile.findFirst({
      where: {
        applicationId,
        membershipId,
        status: SmartCareProfileStatus.ACTIVE,
        membership: {
          status: ApplicationMembershipStatus.ACTIVE,
          deletedAt: null,
          user: { isActive: true, deletedAt: null },
        },
      },
      select: { id: true, membershipId: true },
    });
    if (!profile)
      throw new ConflictException({
        code: 'SMARTCARE_PATIENT_PROFILE_REQUIRED',
        message: 'An active patient profile is required.',
      });
    return profile;
  }

  async requireRelationship(
    applicationId: string,
    patientMembershipId: string,
    practitionerMembershipId: string,
    effectiveAt: Date,
    client: CareClient = this.prisma,
    lock = false,
  ): Promise<CareRelationship> {
    const { patient, practitioner } = await this.requireProfiles(
      applicationId,
      patientMembershipId,
      practitionerMembershipId,
      client,
      lock,
    );
    const assignment = await client.careTeamAssignment.findFirst({
      where: {
        applicationId,
        patientProfileId: patient.id,
        practitionerProfileId: practitioner.id,
        startsAt: { lte: effectiveAt },
        OR: [{ endedAt: null }, { endedAt: { gt: effectiveAt } }],
      },
      select: { id: true },
      orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
    });
    if (!assignment) this.relationshipRequired();
    return {
      patientProfileId: patient.id,
      practitionerProfileId: practitioner.id,
      assignmentId: assignment.id,
    };
  }

  async requireProfiles(
    applicationId: string,
    patientMembershipId: string,
    practitionerMembershipId: string,
    client: CareClient = this.prisma,
    lock = false,
  ): Promise<CareProfiles> {
    if (lock)
      await this.lockCareDecision(
        client,
        applicationId,
        patientMembershipId,
        practitionerMembershipId,
      );
    const [patient, practitioner] = await Promise.all([
      this.requirePatient(applicationId, patientMembershipId, client),
      this.requirePractitioner(applicationId, practitionerMembershipId, client),
    ]);
    return { patient, practitioner };
  }

  async requireRelationshipsAt(
    applicationId: string,
    patientMembershipId: string,
    practitionerMembershipId: string,
    effectiveAts: Date[],
    client: CareClient = this.prisma,
  ): Promise<Map<number, CareRelationship>> {
    const { patient, practitioner } = await this.requireProfiles(
      applicationId,
      patientMembershipId,
      practitionerMembershipId,
      client,
    );
    const instants = [
      ...new Map(
        effectiveAts.map((effectiveAt) => [effectiveAt.getTime(), effectiveAt]),
      ).values(),
    ].filter((effectiveAt) => Number.isFinite(effectiveAt.getTime()));
    if (!instants.length) this.relationshipRequired();
    const earliest = new Date(
      Math.min(...instants.map((effectiveAt) => effectiveAt.getTime())),
    );
    const latest = new Date(
      Math.max(...instants.map((effectiveAt) => effectiveAt.getTime())),
    );
    const assignments = await client.careTeamAssignment.findMany({
      where: {
        applicationId,
        patientProfileId: patient.id,
        practitionerProfileId: practitioner.id,
        startsAt: { lte: latest },
        OR: [{ endedAt: null }, { endedAt: { gt: earliest } }],
      },
      select: { id: true, startsAt: true, endedAt: true },
      orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
    });
    const relationships = new Map<number, CareRelationship>();
    for (const effectiveAt of instants) {
      const assignment = assignments.find(
        (candidate) =>
          candidate.startsAt <= effectiveAt &&
          (!candidate.endedAt || candidate.endedAt > effectiveAt),
      );
      if (assignment)
        relationships.set(effectiveAt.getTime(), {
          patientProfileId: patient.id,
          practitionerProfileId: practitioner.id,
          assignmentId: assignment.id,
        });
    }
    if (!relationships.size) this.relationshipRequired();
    return relationships;
  }

  async currentOrFuturePractitionerMembershipIdsForPatient(
    applicationId: string,
    patientMembershipId: string,
    client: CareClient = this.prisma,
  ): Promise<string[]> {
    const patient = await this.requirePatient(
      applicationId,
      patientMembershipId,
      client,
    );
    const assignments = await client.careTeamAssignment.findMany({
      where: {
        applicationId,
        patientProfileId: patient.id,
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
    return [
      ...new Set(
        assignments.map(({ practitioner }) => practitioner.membershipId),
      ),
    ];
  }

  async lockPatientMutation(
    client: CareClient,
    applicationId: string,
    membershipId: string,
  ) {
    await this.lockKeys(client, [
      this.patientOrPractitionerKey(applicationId, 'patient', membershipId),
    ]);
  }

  async lockPractitionerMutation(
    client: CareClient,
    applicationId: string,
    membershipId: string,
  ) {
    await this.lockKeys(client, [
      this.patientOrPractitionerKey(
        applicationId,
        'practitioner',
        membershipId,
      ),
    ]);
  }

  async lockCareDecision(
    client: CareClient,
    applicationId: string,
    patientMembershipId: string,
    practitionerMembershipId: string,
  ) {
    await this.lockKeys(client, [
      this.patientOrPractitionerKey(
        applicationId,
        'patient',
        patientMembershipId,
      ),
      this.patientOrPractitionerKey(
        applicationId,
        'practitioner',
        practitionerMembershipId,
      ),
      `${applicationId}:smartcare:relationship:${patientMembershipId}:${practitionerMembershipId}`,
    ]);
  }

  private async lockKeys(client: CareClient, keys: string[]) {
    for (const key of [...new Set(keys)].sort())
      await client.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${key})) IS NULL AS locked`;
  }

  private patientOrPractitionerKey(
    applicationId: string,
    kind: 'patient' | 'practitioner',
    membershipId: string,
  ) {
    return `${applicationId}:smartcare:${kind}:${membershipId}`;
  }

  private relationshipRequired(): never {
    throw new ForbiddenException({
      code: 'SMARTCARE_CARE_RELATIONSHIP_REQUIRED',
      message:
        'An active care-team relationship is required for this patient and practitioner.',
    });
  }
}
