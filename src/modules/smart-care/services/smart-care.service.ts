import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApplicationMembershipStatus,
  CareTeamAssignmentRole,
  CareTeamAssignmentStatus,
  Prisma,
  SmartCareProfileStatus,
} from '@prisma/client';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationAccessPolicyService } from '@/modules/application-access/policies/application-access-policy.service';
import { ApplicationRuntimePolicyService } from '@/modules/application-access/policies/application-runtime-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import {
  CreateCareTeamAssignmentDto,
  EndCareTeamAssignmentDto,
  UpsertPatientProfileDto,
  UpsertPractitionerProfileDto,
} from '@/modules/smart-care/dto/smart-care.dto';
import { CareRelationshipPolicyService } from '@/modules/smart-care/policies/care-relationship-policy.service';

const memberView = {
  id: true,
  userId: true,
  status: true,
  user: {
    select: {
      username: true,
      isActive: true,
      profile: { select: { firstName: true, lastName: true, avatar: true } },
    },
  },
} satisfies Prisma.ApplicationMembershipSelect;

@Injectable()
export class SmartCareService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ownerPolicy: ApplicationAccessPolicyService,
    private readonly runtime: ApplicationRuntimePolicyService,
    private readonly mutation: ApplicationMutationService,
    private readonly careRelationships: CareRelationshipPolicyService,
  ) {}

  async me(lang: string, actor: AuthenticatedUser, applicationId: string) {
    const scope = await this.runtime.resolve(actor, applicationId);
    if (!scope.membership)
      throw new ForbiddenException({
        code: 'SMARTCARE_MEMBERSHIP_REQUIRED',
        message: 'An active application membership is required.',
      });
    const [patientProfile, practitionerProfile] = await Promise.all([
      this.prisma.patientProfile.findUnique({
        where: {
          applicationId_membershipId: {
            applicationId,
            membershipId: scope.membership.id,
          },
        },
      }),
      this.prisma.practitionerProfile.findUnique({
        where: {
          applicationId_membershipId: {
            applicationId,
            membershipId: scope.membership.id,
          },
        },
      }),
    ]);
    const profileFilters = [
      ...(patientProfile ? [{ patientProfileId: patientProfile.id }] : []),
      ...(practitionerProfile
        ? [{ practitionerProfileId: practitionerProfile.id }]
        : []),
    ];
    const careTeam = profileFilters.length
      ? await this.prisma.careTeamAssignment.findMany({
          where: { applicationId, OR: profileFilters },
          include: {
            patient: { include: { membership: { select: memberView } } },
            practitioner: { include: { membership: { select: memberView } } },
          },
          orderBy: [{ status: 'asc' }, { startsAt: 'desc' }, { id: 'asc' }],
        })
      : [];
    return this.response(lang, 'smartCare.me.retrieved', {
      membership: scope.membership,
      patientProfile,
      practitionerProfile,
      careTeam,
    });
  }

  async directory(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
  ) {
    await this.ownerPolicy.requireOwner(actor, applicationId);
    const [patients, practitioners, careTeam] = await Promise.all([
      this.prisma.patientProfile.findMany({
        where: { applicationId },
        include: { membership: { select: memberView } },
        orderBy: [{ status: 'asc' }, { medicalRecordNumber: 'asc' }],
      }),
      this.prisma.practitionerProfile.findMany({
        where: { applicationId },
        include: { membership: { select: memberView } },
        orderBy: [{ status: 'asc' }, { practitionerNumber: 'asc' }],
      }),
      this.prisma.careTeamAssignment.findMany({
        where: { applicationId },
        include: {
          patient: { include: { membership: { select: memberView } } },
          practitioner: { include: { membership: { select: memberView } } },
        },
        orderBy: [{ status: 'asc' }, { startsAt: 'desc' }, { id: 'asc' }],
      }),
    ]);
    return this.response(lang, 'smartCare.directory.retrieved', {
      patients,
      practitioners,
      careTeam,
    });
  }

  async upsertPatient(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    membershipId: string,
    dto: UpsertPatientProfileDto,
  ) {
    const application = await this.ownerPolicy.requireOwner(
      actor,
      applicationId,
    );
    try {
      const profile = await this.prisma.$transaction(async (tx) => {
        await this.careRelationships.lockPatientMutation(
          tx,
          applicationId,
          membershipId,
        );
        await this.requireActiveMembership(tx, applicationId, membershipId);
        let profileId: string;
        if (dto.version === 0) {
          const created = await tx.patientProfile.create({
            data: {
              applicationId,
              membershipId,
              medicalRecordNumber: this.identifier(
                dto.medicalRecordNumber,
                'PAT',
              ),
              status: dto.status ?? SmartCareProfileStatus.ACTIVE,
              createdBy: actor.id,
              updatedBy: actor.id,
            },
          });
          profileId = created.id;
        } else {
          const updated = await tx.patientProfile.updateMany({
            where: {
              applicationId,
              membershipId,
              version: dto.version,
            },
            data: {
              ...(dto.medicalRecordNumber
                ? {
                    medicalRecordNumber: this.identifier(
                      dto.medicalRecordNumber,
                      'PAT',
                    ),
                  }
                : {}),
              ...(dto.status ? { status: dto.status } : {}),
              updatedBy: actor.id,
              version: { increment: 1 },
            },
          });
          if (updated.count !== 1) this.versionConflict('PATIENT');
          const current = await tx.patientProfile.findUniqueOrThrow({
            where: {
              applicationId_membershipId: { applicationId, membershipId },
            },
            select: { id: true },
          });
          profileId = current.id;
        }
        const current = await tx.patientProfile.findUniqueOrThrow({
          where: { id: profileId },
        });
        await this.changed(tx, {
          actorId: actor.id,
          workspaceId: application.workspaceId,
          applicationId,
          action: 'SMARTCARE_PATIENT_PROFILE_UPSERTED',
          eventType: 'smartcare.patient-profile.upserted.v1',
          aggregateType: 'PatientProfile',
          aggregateId: current.id,
          payload: {
            membershipId,
            status: current.status,
            version: current.version,
          },
        });
        return current;
      });
      return this.response(lang, 'smartCare.patient.saved', { profile });
    } catch (error) {
      this.mapUnique(error, 'SMARTCARE_PATIENT_PROFILE_CONFLICT');
    }
  }

  async upsertPractitioner(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    membershipId: string,
    dto: UpsertPractitionerProfileDto,
  ) {
    const application = await this.ownerPolicy.requireOwner(
      actor,
      applicationId,
    );
    try {
      const profile = await this.prisma.$transaction(async (tx) => {
        await this.careRelationships.lockPractitionerMutation(
          tx,
          applicationId,
          membershipId,
        );
        await this.requireActiveMembership(tx, applicationId, membershipId);
        let profileId: string;
        if (dto.version === 0) {
          const created = await tx.practitionerProfile.create({
            data: {
              applicationId,
              membershipId,
              practitionerNumber: this.identifier(
                dto.practitionerNumber,
                'PRC',
              ),
              licenseNumber: dto.licenseNumber
                ? this.identifier(dto.licenseNumber, 'LIC')
                : null,
              specialty: dto.specialty?.trim() || null,
              status: dto.status ?? SmartCareProfileStatus.ACTIVE,
              createdBy: actor.id,
              updatedBy: actor.id,
            },
          });
          profileId = created.id;
        } else {
          const updated = await tx.practitionerProfile.updateMany({
            where: {
              applicationId,
              membershipId,
              version: dto.version,
            },
            data: {
              ...(dto.practitionerNumber
                ? {
                    practitionerNumber: this.identifier(
                      dto.practitionerNumber,
                      'PRC',
                    ),
                  }
                : {}),
              ...(dto.licenseNumber
                ? {
                    licenseNumber: this.identifier(dto.licenseNumber, 'LIC'),
                  }
                : {}),
              ...(dto.specialty ? { specialty: dto.specialty.trim() } : {}),
              ...(dto.status ? { status: dto.status } : {}),
              updatedBy: actor.id,
              version: { increment: 1 },
            },
          });
          if (updated.count !== 1) this.versionConflict('PRACTITIONER');
          const current = await tx.practitionerProfile.findUniqueOrThrow({
            where: {
              applicationId_membershipId: { applicationId, membershipId },
            },
            select: { id: true },
          });
          profileId = current.id;
        }
        const current = await tx.practitionerProfile.findUniqueOrThrow({
          where: { id: profileId },
        });
        await this.changed(tx, {
          actorId: actor.id,
          workspaceId: application.workspaceId,
          applicationId,
          action: 'SMARTCARE_PRACTITIONER_PROFILE_UPSERTED',
          eventType: 'smartcare.practitioner-profile.upserted.v1',
          aggregateType: 'PractitionerProfile',
          aggregateId: current.id,
          payload: {
            membershipId,
            status: current.status,
            version: current.version,
          },
        });
        return current;
      });
      return this.response(lang, 'smartCare.practitioner.saved', { profile });
    } catch (error) {
      this.mapUnique(error, 'SMARTCARE_PRACTITIONER_PROFILE_CONFLICT');
    }
  }

  async assign(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: CreateCareTeamAssignmentDto,
  ) {
    const application = await this.ownerPolicy.requireOwner(
      actor,
      applicationId,
    );
    try {
      const assignment = await this.prisma.$transaction(async (tx) => {
        const [candidatePatient, candidatePractitioner] = await Promise.all([
          tx.patientProfile.findFirst({
            where: {
              id: dto.patientProfileId,
              applicationId,
              status: SmartCareProfileStatus.ACTIVE,
              membership: {
                status: ApplicationMembershipStatus.ACTIVE,
                deletedAt: null,
                user: { isActive: true, deletedAt: null },
              },
            },
            select: { id: true, membershipId: true },
          }),
          tx.practitionerProfile.findFirst({
            where: {
              id: dto.practitionerProfileId,
              applicationId,
              status: SmartCareProfileStatus.ACTIVE,
              membership: {
                status: ApplicationMembershipStatus.ACTIVE,
                deletedAt: null,
                user: { isActive: true, deletedAt: null },
              },
            },
            select: { id: true, membershipId: true },
          }),
        ]);
        if (!candidatePatient || !candidatePractitioner)
          throw new BadRequestException({
            code: 'SMARTCARE_PROFILE_SCOPE_INVALID',
            message:
              'Both profiles must be active and belong to this application.',
          });
        if (
          candidatePatient.membershipId === candidatePractitioner.membershipId
        )
          throw new BadRequestException({
            code: 'SMARTCARE_SELF_CARE_ASSIGNMENT_FORBIDDEN',
            message:
              'A member cannot be assigned as their own care practitioner.',
          });
        await this.careRelationships.lockCareDecision(
          tx,
          applicationId,
          candidatePatient.membershipId,
          candidatePractitioner.membershipId,
        );
        const { patient, practitioner } =
          await this.careRelationships.requireProfiles(
            applicationId,
            candidatePatient.membershipId,
            candidatePractitioner.membershipId,
            tx,
          );
        if (
          patient.id !== dto.patientProfileId ||
          practitioner.id !== dto.practitionerProfileId
        )
          throw new BadRequestException({
            code: 'SMARTCARE_PROFILE_SCOPE_INVALID',
            message:
              'Both profiles must be active and belong to this application.',
          });
        const created = await tx.careTeamAssignment.create({
          data: {
            applicationId,
            patientProfileId: patient.id,
            practitionerProfileId: practitioner.id,
            role: dto.role ?? CareTeamAssignmentRole.PRIMARY,
            ...(dto.startsAt ? { startsAt: new Date(dto.startsAt) } : {}),
            createdBy: actor.id,
            updatedBy: actor.id,
          },
        });
        await this.changed(tx, {
          actorId: actor.id,
          workspaceId: application.workspaceId,
          applicationId,
          action: 'SMARTCARE_CARE_TEAM_ASSIGNED',
          eventType: 'smartcare.care-team.assigned.v1',
          aggregateType: 'CareTeamAssignment',
          aggregateId: created.id,
          payload: {
            patientProfileId: created.patientProfileId,
            practitionerProfileId: created.practitionerProfileId,
            role: created.role,
            startsAt: created.startsAt.toISOString(),
          },
        });
        return created;
      });
      return this.response(lang, 'smartCare.assignment.created', {
        assignment,
      });
    } catch (error) {
      this.mapUnique(error, 'SMARTCARE_ACTIVE_ASSIGNMENT_EXISTS');
    }
  }

  async endAssignment(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    assignmentId: string,
    dto: EndCareTeamAssignmentDto,
  ) {
    const application = await this.ownerPolicy.requireOwner(
      actor,
      applicationId,
    );
    const assignment = await this.prisma.$transaction(async (tx) => {
      let current = await tx.careTeamAssignment.findFirst({
        where: { id: assignmentId, applicationId },
        include: {
          patient: { select: { membershipId: true } },
          practitioner: { select: { membershipId: true } },
        },
      });
      if (!current)
        throw new NotFoundException({
          code: 'SMARTCARE_ASSIGNMENT_NOT_FOUND',
          message: 'Care-team assignment was not found.',
        });
      await this.careRelationships.lockCareDecision(
        tx,
        applicationId,
        current.patient.membershipId,
        current.practitioner.membershipId,
      );
      current = await tx.careTeamAssignment.findFirst({
        where: { id: assignmentId, applicationId },
        include: {
          patient: { select: { membershipId: true } },
          practitioner: { select: { membershipId: true } },
        },
      });
      if (!current)
        throw new NotFoundException({
          code: 'SMARTCARE_ASSIGNMENT_NOT_FOUND',
          message: 'Care-team assignment was not found.',
        });
      const commandAt = new Date();
      const futureAssignment = current.startsAt > commandAt;
      const requestedEnd = dto.endedAt ? new Date(dto.endedAt) : commandAt;
      const endedAt = futureAssignment ? current.startsAt : requestedEnd;
      if (
        (futureAssignment &&
          dto.endedAt !== undefined &&
          requestedEnd.getTime() !== current.startsAt.getTime()) ||
        (!futureAssignment &&
          (endedAt < current.startsAt || endedAt > commandAt))
      )
        throw new BadRequestException({
          code: 'SMARTCARE_ASSIGNMENT_END_INVALID',
          message:
            'The assignment end must be on or after its start and not in the future. A future assignment is cancelled at its start instant.',
        });
      const updated = await tx.careTeamAssignment.updateMany({
        where: {
          id: assignmentId,
          applicationId,
          version: dto.version,
          status: CareTeamAssignmentStatus.ACTIVE,
          endedAt: null,
        },
        data: {
          status: CareTeamAssignmentStatus.ENDED,
          endedAt,
          endReason: dto.reason?.trim() || null,
          endedBy: actor.id,
          updatedBy: actor.id,
          version: { increment: 1 },
        },
      });
      if (updated.count !== 1) this.versionConflict('ASSIGNMENT');
      const result = await tx.careTeamAssignment.findUniqueOrThrow({
        where: { id: assignmentId },
      });
      await this.changed(tx, {
        actorId: actor.id,
        workspaceId: application.workspaceId,
        applicationId,
        action: 'SMARTCARE_CARE_TEAM_ENDED',
        eventType: 'smartcare.care-team.ended.v1',
        aggregateType: 'CareTeamAssignment',
        aggregateId: result.id,
        payload: {
          patientProfileId: result.patientProfileId,
          practitionerProfileId: result.practitionerProfileId,
          endedAt: result.endedAt!.toISOString(),
          cancelledBeforeStart: futureAssignment,
          version: result.version,
        },
      });
      return result;
    });
    return this.response(lang, 'smartCare.assignment.ended', { assignment });
  }

  private async requireActiveMembership(
    tx: Prisma.TransactionClient,
    applicationId: string,
    membershipId: string,
  ) {
    const membership = await tx.applicationMembership.findFirst({
      where: {
        id: membershipId,
        applicationId,
        status: ApplicationMembershipStatus.ACTIVE,
        deletedAt: null,
        user: { isActive: true, deletedAt: null },
      },
      select: { id: true },
    });
    if (!membership)
      throw new BadRequestException({
        code: 'SMARTCARE_MEMBERSHIP_SCOPE_INVALID',
        message: 'The selected member is not active in this application.',
      });
    return membership;
  }

  private async changed(
    tx: Prisma.TransactionClient,
    input: {
      actorId: string;
      workspaceId: string;
      applicationId: string;
      action: string;
      eventType: string;
      aggregateType: string;
      aggregateId: string;
      payload: Prisma.InputJsonObject;
    },
  ) {
    await Promise.all([
      this.mutation.audit(tx, {
        actorId: input.actorId,
        workspaceId: input.workspaceId,
        applicationId: input.applicationId,
        action: input.action,
        resource: input.aggregateType,
        resourceId: input.aggregateId,
        newValue: input.payload,
      }),
      this.mutation.event(
        tx,
        input.eventType,
        input.aggregateType,
        input.aggregateId,
        {
          eventVersion: 1,
          applicationId: input.applicationId,
          workspaceId: input.workspaceId,
          actorId: input.actorId,
          ...input.payload,
        },
      ),
    ]);
  }

  private identifier(value: string | undefined, prefix: string): string {
    return (
      value?.trim().toUpperCase() ||
      `${prefix}-${randomUUID().slice(0, 8).toUpperCase()}`
    );
  }

  private mapUnique(error: unknown, code: string): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    )
      throw new ConflictException({
        code,
        message: 'The requested SmartCare identity or relationship exists.',
      });
    throw error;
  }

  private versionConflict(resource: string): never {
    throw new ConflictException({
      code: `SMARTCARE_${resource}_VERSION_CONFLICT`,
      message: 'The SmartCare resource changed before this request.',
    });
  }

  private response(
    lang: string,
    messageKey: Parameters<typeof buildLocalizedResponse>[1]['messageKey'],
    data: Record<string, unknown>,
  ) {
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey,
      service: 'smart-care',
      domain: 'smart-care',
      data,
    });
  }
}
