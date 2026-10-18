import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApplicationMembershipStatus,
  ApplicationMemberRole,
  AppointmentStatus,
  CapabilityAudienceScope,
  Prisma,
  SmartCareProfileStatus,
} from '@prisma/client';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import {
  AppointmentTransitionAction,
  BookAppointmentDto,
  CreateAppointmentAvailabilityDto,
  ListAppointmentSlotsDto,
  ListAppointmentsDto,
  RescheduleAppointmentDto,
  TransitionAppointmentDto,
  UpdateAppointmentAvailabilityDto,
} from '@/modules/capabilities/dto/appointment-capability.dto';
import { CapabilityRuntimeService } from '@/modules/capabilities/services/capability-runtime.service';
import { CareRelationshipPolicyService } from '@/modules/smart-care/policies/care-relationship-policy.service';

const memberSummary = {
  id: true,
  userId: true,
  user: {
    select: {
      username: true,
      email: true,
      profile: { select: { firstName: true, lastName: true, avatar: true } },
    },
  },
} satisfies Prisma.ApplicationMembershipSelect;

const appointmentInclude = {
  provider: { select: memberSummary },
  customer: { select: memberSummary },
  practitionerProfile: {
    select: { id: true, specialty: true, status: true },
  },
  patientProfile: {
    select: { id: true, status: true },
  },
} satisfies Prisma.CapabilityAppointmentInclude;

type RuntimeInstallation = Awaited<
  ReturnType<CapabilityRuntimeService['requireActive']>
>;

interface AppointmentAccess {
  installation: RuntimeInstallation;
  membershipId?: string;
  owner: boolean;
  scopes: Set<CapabilityAudienceScope>;
  workspaceId: string;
}

@Injectable()
export class AppointmentsService {
  private readonly capabilityKey = 'scheduling.appointments';

  constructor(
    private readonly prisma: PrismaService,
    private readonly runtime: CapabilityRuntimeService,
    private readonly mutations: ApplicationMutationService,
    private readonly careRelationships: CareRelationshipPolicyService,
  ) {}

  async providers(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    panelId?: string,
  ) {
    const access = await this.access(actor, applicationId, panelId);
    const providerRoleIds = this.bindingRoleIds(
      access.installation,
      CapabilityAudienceScope.INITIATOR,
    );
    const careRequired = this.careRelationships.required(
      access.installation.config,
    );
    const assignedProviderMembershipIds =
      careRequired &&
      !this.canModerate(access) &&
      access.membershipId &&
      access.scopes.has(CapabilityAudienceScope.PARTICIPANT)
        ? await this.careRelationships.currentOrFuturePractitionerMembershipIdsForPatient(
            applicationId,
            access.membershipId,
          )
        : undefined;
    const providers = await this.prisma.applicationMembership.findMany({
      where: {
        applicationId,
        status: ApplicationMembershipStatus.ACTIVE,
        deletedAt: null,
        user: { isActive: true, deletedAt: null },
        roles: { some: { roleId: { in: providerRoleIds } } },
        ...(assignedProviderMembershipIds
          ? { id: { in: assignedProviderMembershipIds } }
          : {}),
        ...(careRequired
          ? {
              practitionerProfile: {
                is: { status: SmartCareProfileStatus.ACTIVE },
              },
            }
          : {}),
      },
      select: {
        ...memberSummary,
        ...(careRequired
          ? {
              practitionerProfile: {
                select: {
                  id: true,
                  specialty: true,
                },
              },
            }
          : {}),
        appointmentAvailability: {
          where: {
            capabilityId: access.installation.id,
            isActive: true,
          },
          orderBy: [{ weekday: 'asc' }, { startMinute: 'asc' }],
        },
      },
      orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
    });
    return this.response(lang, 'providers', { providers });
  }

  async createAvailability(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: CreateAppointmentAvailabilityDto,
    panelId?: string,
  ) {
    const access = await this.access(actor, applicationId, panelId);
    this.assertRange(dto.startMinute, dto.endMinute);
    const providerMembershipId =
      dto.providerMembershipId ?? access.membershipId;
    if (!providerMembershipId)
      throw new ForbiddenException({
        code: 'APPOINTMENT_MEMBERSHIP_REQUIRED',
        message: 'An active application membership is required.',
      });
    if (
      providerMembershipId !== access.membershipId &&
      !this.canModerate(access)
    )
      this.forbidden('Only moderators can manage another provider.');
    await this.assertProviderMembership(
      this.prisma,
      applicationId,
      access.installation,
      providerMembershipId,
    );
    const config = this.config(access.installation.config);
    const availability = await this.prisma.$transaction(
      async (tx) => {
        if (this.careRelationships.required(access.installation.config))
          await this.careRelationships.requirePractitioner(
            applicationId,
            providerMembershipId,
            tx,
            true,
          );
        await this.lockAvailability(
          tx,
          access.installation.id,
          providerMembershipId,
          dto.weekday,
        );
        await this.assertAvailabilityRangeFree(
          tx,
          access.installation.id,
          providerMembershipId,
          dto.weekday,
          dto.startMinute,
          dto.endMinute,
        );
        return tx.capabilityAppointmentAvailability.create({
          data: {
            applicationId,
            capabilityId: access.installation.id,
            providerMembershipId,
            weekday: dto.weekday,
            startMinute: dto.startMinute,
            endMinute: dto.endMinute,
            timezone: this.timezone(config.timezone),
            createdBy: actor.id,
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
    await this.emit(
      'application.capability.appointment.availability.created.v1',
      'CapabilityAppointmentAvailability',
      availability.id,
      applicationId,
      access.workspaceId,
      actor.id,
    );
    return this.response(lang, 'availability.created', { availability });
  }

  async slots(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: ListAppointmentSlotsDto,
  ) {
    const access = await this.access(actor, applicationId, dto.panelId);
    let customerMembershipId = access.membershipId;
    let excludeAppointmentId: string | undefined;
    if (dto.appointmentId) {
      const appointment = await this.prisma.capabilityAppointment.findFirst({
        where: {
          id: dto.appointmentId,
          applicationId,
          capabilityId: access.installation.id,
        },
      });
      if (!appointment) this.notFound();
      if (
        !this.canModerate(access) &&
        appointment.providerMembershipId !== access.membershipId &&
        appointment.customerMembershipId !== access.membershipId
      )
        this.forbidden(
          'Only appointment participants or moderators can view reschedule slots.',
        );
      if (!this.reschedulableStatuses().includes(appointment.status))
        throw new ConflictException({
          code: 'APPOINTMENT_RESCHEDULE_INVALID_STATE',
          message: `Appointment cannot be rescheduled from ${appointment.status}.`,
        });
      customerMembershipId = appointment.customerMembershipId;
      excludeAppointmentId = appointment.id;
    } else {
      if (!access.membershipId)
        this.forbidden('An active application membership is required.');
      if (
        !access.owner &&
        !access.scopes.has(CapabilityAudienceScope.PARTICIPANT)
      )
        this.forbidden(
          'The participant role is required to view bookable slots.',
        );
    }
    if (dto.providerMembershipId === customerMembershipId)
      throw new BadRequestException({
        code: 'APPOINTMENT_SELF_BOOKING_FORBIDDEN',
        message: 'Provider and customer must be different members.',
      });
    await this.assertProviderMembership(
      this.prisma,
      applicationId,
      access.installation,
      dto.providerMembershipId,
    );

    const config = this.config(access.installation.config);
    const timezone = this.timezone(config.timezone);
    const slotMinutes = this.appointmentSlotMinutes(config.slotMinutes);
    const date = this.calendarDate(dto.date);
    const now = new Date();
    const lastBookableInstant = new Date(
      now.getTime() + 366 * 24 * 60 * 60_000,
    );
    const today = this.localParts(now, timezone).date;
    const lastBookableDate = this.localParts(
      lastBookableInstant,
      timezone,
    ).date;
    if (date < today)
      throw new BadRequestException({
        code: 'APPOINTMENT_SLOT_DATE_IN_PAST',
        message: 'Bookable slots cannot be requested for a past date.',
      });
    if (date > lastBookableDate)
      throw new BadRequestException({
        code: 'APPOINTMENT_SLOT_DATE_TOO_FAR',
        message: 'Bookable slots can be requested at most 366 days ahead.',
      });

    const weekday = new Date(`${date}T12:00:00.000Z`).getUTCDay();
    const ranges = await this.prisma.capabilityAppointmentAvailability.findMany(
      {
        where: {
          capabilityId: access.installation.id,
          providerMembershipId: dto.providerMembershipId,
          weekday,
          isActive: true,
        },
        orderBy: [{ startMinute: 'asc' }, { endMinute: 'asc' }],
        select: { startMinute: true, endMinute: true },
      },
    );
    const candidates = new Map<
      string,
      { startAt: Date; endAt: Date; startMinute: number; endMinute: number }
    >();
    const nextDate = this.addCalendarDays(date, 1);
    for (const range of ranges) {
      for (
        let minute = range.startMinute;
        minute + slotMinutes <= range.endMinute;
        minute += slotMinutes
      ) {
        const startAt = this.zonedInstant(date, minute, timezone);
        if (!startAt || startAt <= now || startAt > lastBookableInstant)
          continue;
        const endAt = new Date(startAt.getTime() + slotMinutes * 60_000);
        const startLocal = this.localParts(startAt, timezone);
        const endLocal = this.localParts(endAt, timezone);
        const expectedEnd = minute + slotMinutes;
        if (
          startLocal.date !== date ||
          startLocal.minute !== minute ||
          endLocal.date !== (expectedEnd === 1440 ? nextDate : date) ||
          endLocal.minute !== expectedEnd % 1440
        )
          continue;
        candidates.set(startAt.toISOString(), {
          startAt,
          endAt,
          startMinute: minute,
          endMinute: expectedEnd,
        });
      }
    }

    let orderedCandidates = [...candidates.values()].sort(
      (left, right) => left.startAt.getTime() - right.startAt.getTime(),
    );
    if (
      customerMembershipId &&
      this.careRelationships.required(access.installation.config)
    ) {
      if (this.canModerate(access))
        await this.careRelationships.requireProfiles(
          applicationId,
          customerMembershipId,
          dto.providerMembershipId,
        );
      else if (orderedCandidates.length) {
        const relationships =
          await this.careRelationships.requireRelationshipsAt(
            applicationId,
            customerMembershipId,
            dto.providerMembershipId,
            orderedCandidates.map(({ startAt }) => startAt),
          );
        orderedCandidates = orderedCandidates.filter(({ startAt }) =>
          relationships.has(startAt.getTime()),
        );
      } else
        await this.careRelationships.requireProfiles(
          applicationId,
          customerMembershipId,
          dto.providerMembershipId,
        );
    } else if (this.careRelationships.required(access.installation.config))
      await this.careRelationships.requirePractitioner(
        applicationId,
        dto.providerMembershipId,
      );
    const first = orderedCandidates[0];
    const last = orderedCandidates.at(-1);
    const conflicts =
      first && last
        ? await this.prisma.capabilityAppointment.findMany({
            where: {
              applicationId,
              capabilityId: access.installation.id,
              status: {
                in: this.reservedStatuses(),
              },
              ...(excludeAppointmentId
                ? { id: { not: excludeAppointmentId } }
                : {}),
              startAt: { lt: last.endAt },
              endAt: { gt: first.startAt },
              OR: [
                { providerMembershipId: dto.providerMembershipId },
                { customerMembershipId },
              ],
            },
            select: { startAt: true, endAt: true },
          })
        : [];
    const slots = orderedCandidates
      .filter(
        (candidate) =>
          !conflicts.some(
            (conflict) =>
              conflict.startAt < candidate.endAt &&
              conflict.endAt > candidate.startAt,
          ),
      )
      .map((candidate) => ({
        startAt: candidate.startAt.toISOString(),
        endAt: candidate.endAt.toISOString(),
        startMinute: candidate.startMinute,
        endMinute: candidate.endMinute,
      }));

    return this.response(lang, 'slots.listed', {
      providerMembershipId: dto.providerMembershipId,
      date,
      timezone,
      slotMinutes,
      slots,
    });
  }

  async updateAvailability(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    availabilityId: string,
    dto: UpdateAppointmentAvailabilityDto,
    panelId?: string,
  ) {
    const access = await this.access(actor, applicationId, panelId);
    const current =
      await this.prisma.capabilityAppointmentAvailability.findFirst({
        where: {
          id: availabilityId,
          applicationId,
          capabilityId: access.installation.id,
        },
      });
    if (!current) this.notFound();
    if (
      current.providerMembershipId !== access.membershipId &&
      !this.canModerate(access)
    )
      this.forbidden('Only moderators can manage another provider.');
    const startMinute = dto.startMinute ?? current.startMinute;
    const endMinute = dto.endMinute ?? current.endMinute;
    this.assertRange(startMinute, endMinute);
    const availability = await this.prisma.$transaction(
      async (tx) => {
        if (this.careRelationships.required(access.installation.config))
          await this.careRelationships.requirePractitioner(
            applicationId,
            current.providerMembershipId,
            tx,
            true,
          );
        await this.lockAvailability(
          tx,
          access.installation.id,
          current.providerMembershipId,
          current.weekday,
        );
        const remainsActive = dto.isActive ?? current.isActive;
        if (remainsActive)
          await this.assertAvailabilityRangeFree(
            tx,
            access.installation.id,
            current.providerMembershipId,
            current.weekday,
            startMinute,
            endMinute,
            current.id,
          );
        const updated = await tx.capabilityAppointmentAvailability.updateMany({
          where: { id: current.id, version: dto.version },
          data: {
            startMinute,
            endMinute,
            ...(dto.isActive === undefined ? {} : { isActive: dto.isActive }),
            version: { increment: 1 },
          },
        });
        if (updated.count !== 1) this.versionConflict();
        return tx.capabilityAppointmentAvailability.findUniqueOrThrow({
          where: { id: current.id },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
    await this.emit(
      'application.capability.appointment.availability.updated.v1',
      'CapabilityAppointmentAvailability',
      availability.id,
      applicationId,
      access.workspaceId,
      actor.id,
    );
    return this.response(lang, 'availability.updated', { availability });
  }

  async book(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: BookAppointmentDto,
    panelId?: string,
  ) {
    const access = await this.access(actor, applicationId, panelId);
    if (!access.membershipId)
      this.forbidden('An active application membership is required.');
    if (
      !access.owner &&
      !access.scopes.has(CapabilityAudienceScope.PARTICIPANT)
    )
      this.forbidden('The participant role is required to book appointments.');
    if (dto.providerMembershipId === access.membershipId)
      throw new BadRequestException({
        code: 'APPOINTMENT_SELF_BOOKING_FORBIDDEN',
        message: 'Provider and customer must be different members.',
      });
    await this.assertProviderMembership(
      this.prisma,
      applicationId,
      access.installation,
      dto.providerMembershipId,
    );
    const config = this.config(access.installation.config);
    const startAt = new Date(dto.startAt);
    const slotMinutes = this.appointmentSlotMinutes(config.slotMinutes);
    const endAt = new Date(startAt.getTime() + slotMinutes * 60_000);
    this.assertFutureSlot(startAt);
    const timezone = this.timezone(config.timezone);
    const appointment = await this.prisma.$transaction(
      async (tx) => {
        await this.lockAppointmentParticipants(tx, applicationId, [
          dto.providerMembershipId,
          access.membershipId!,
        ]);
        await this.lockEligibleAppointmentParticipants(
          tx,
          applicationId,
          access.installation,
          dto.providerMembershipId,
          access.membershipId!,
        );
        const careProfiles = await this.resolveCareProfiles(
          tx,
          access,
          applicationId,
          access.membershipId!,
          dto.providerMembershipId,
          startAt,
        );
        await this.assertAvailability(
          tx,
          access.installation.id,
          dto.providerMembershipId,
          startAt,
          endAt,
          timezone,
          slotMinutes,
        );
        await this.assertAppointmentSlotFree(
          tx,
          applicationId,
          dto.providerMembershipId,
          access.membershipId!,
          startAt,
          endAt,
        );
        const created = await tx.capabilityAppointment.create({
          data: {
            applicationId,
            capabilityId: access.installation.id,
            providerMembershipId: dto.providerMembershipId,
            customerMembershipId: access.membershipId!,
            ...careProfiles,
            startAt,
            endAt,
            timezone,
            reason: dto.reason?.trim() || null,
            createdBy: actor.id,
          },
          include: appointmentInclude,
        });
        await this.recordAppointmentCommand(tx, {
          actorId: actor.id,
          workspaceId: access.workspaceId,
          applicationId,
          appointmentId: created.id,
          action: 'APPLICATION_CAPABILITY_APPOINTMENT_REQUESTED',
          eventType: 'application.capability.appointment.requested.v1',
          newValue: this.appointmentSnapshot(created),
          payload: {
            status: created.status,
            providerMembershipId: created.providerMembershipId,
            customerMembershipId: created.customerMembershipId,
            startAt: created.startAt.toISOString(),
            endAt: created.endAt.toISOString(),
          },
        });
        return created;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
    return this.response(lang, 'appointment.requested', { appointment });
  }

  async reschedule(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    appointmentId: string,
    dto: RescheduleAppointmentDto,
    panelId?: string,
  ) {
    const access = await this.access(actor, applicationId, panelId);
    const current = await this.prisma.capabilityAppointment.findFirst({
      where: {
        id: appointmentId,
        applicationId,
        capabilityId: access.installation.id,
      },
    });
    if (!current) this.notFound();
    const participant =
      current.providerMembershipId === access.membershipId ||
      current.customerMembershipId === access.membershipId;
    if (!participant && !this.canModerate(access))
      this.forbidden(
        'Only appointment participants or moderators can reschedule an appointment.',
      );
    if (!this.reschedulableStatuses().includes(current.status))
      throw new ConflictException({
        code: 'APPOINTMENT_RESCHEDULE_INVALID_STATE',
        message: `Appointment cannot be rescheduled from ${current.status}.`,
      });

    const providerMembershipId =
      dto.providerMembershipId ?? current.providerMembershipId;
    if (providerMembershipId === current.customerMembershipId)
      throw new BadRequestException({
        code: 'APPOINTMENT_SELF_BOOKING_FORBIDDEN',
        message: 'Provider and customer must be different members.',
      });
    await this.assertProviderMembership(
      this.prisma,
      applicationId,
      access.installation,
      providerMembershipId,
    );
    const config = this.config(access.installation.config);
    const slotMinutes = this.appointmentSlotMinutes(config.slotMinutes);
    const timezone = this.timezone(config.timezone);
    const startAt = new Date(dto.startAt);
    const endAt = new Date(startAt.getTime() + slotMinutes * 60_000);
    this.assertFutureSlot(startAt);

    const appointment = await this.prisma.$transaction(
      async (tx) => {
        await this.lockAppointmentParticipants(tx, applicationId, [
          current.providerMembershipId,
          providerMembershipId,
          current.customerMembershipId,
        ]);
        await this.lockEligibleAppointmentParticipants(
          tx,
          applicationId,
          access.installation,
          providerMembershipId,
          current.customerMembershipId,
        );
        const careProfiles = this.careRelationships.required(
          access.installation.config,
        )
          ? await this.resolveCareProfiles(
              tx,
              access,
              applicationId,
              current.customerMembershipId,
              providerMembershipId,
              startAt,
            )
          : {
              patientProfileId: null,
              practitionerProfileId: null,
            };
        await this.assertAvailability(
          tx,
          access.installation.id,
          providerMembershipId,
          startAt,
          endAt,
          timezone,
          slotMinutes,
        );
        await this.assertAppointmentSlotFree(
          tx,
          applicationId,
          providerMembershipId,
          current.customerMembershipId,
          startAt,
          endAt,
          current.id,
        );
        const updated = await tx.capabilityAppointment.updateMany({
          where: {
            id: current.id,
            applicationId,
            capabilityId: access.installation.id,
            version: dto.version,
            status: current.status,
          },
          data: {
            providerMembershipId,
            ...careProfiles,
            startAt,
            endAt,
            timezone,
            status: AppointmentStatus.PENDING,
            version: { increment: 1 },
          },
        });
        if (updated.count !== 1) this.versionConflict();
        const result = await tx.capabilityAppointment.findUniqueOrThrow({
          where: { id: current.id },
          include: appointmentInclude,
        });
        await this.recordAppointmentCommand(tx, {
          actorId: actor.id,
          workspaceId: access.workspaceId,
          applicationId,
          appointmentId: result.id,
          action: 'APPLICATION_CAPABILITY_APPOINTMENT_RESCHEDULED',
          eventType: 'application.capability.appointment.rescheduled.v1',
          oldValue: this.appointmentSnapshot(current),
          newValue: this.appointmentSnapshot(result),
          payload: {
            reason: dto.reason?.trim() || null,
            oldProviderMembershipId: current.providerMembershipId,
            newProviderMembershipId: result.providerMembershipId,
            oldStartAt: current.startAt.toISOString(),
            oldEndAt: current.endAt.toISOString(),
            newStartAt: result.startAt.toISOString(),
            newEndAt: result.endAt.toISOString(),
            oldStatus: current.status,
            newStatus: result.status,
          },
        });
        return result;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
    return this.response(lang, 'appointment.rescheduled', { appointment });
  }

  async list(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    dto: ListAppointmentsDto,
    panelId?: string,
  ) {
    const access = await this.access(actor, applicationId, panelId);
    if (dto.from && dto.to && new Date(dto.from) >= new Date(dto.to))
      throw new BadRequestException({
        code: 'APPOINTMENT_DATE_RANGE_INVALID',
        message: 'The from date must be earlier than the to date.',
      });
    const participantFilter = this.canModerate(access)
      ? {}
      : access.membershipId
        ? {
            OR: [
              { providerMembershipId: access.membershipId },
              { customerMembershipId: access.membershipId },
            ],
          }
        : { id: '00000000-0000-0000-0000-000000000000' };
    const appointments = await this.prisma.capabilityAppointment.findMany({
      where: {
        applicationId,
        capabilityId: access.installation.id,
        ...participantFilter,
        ...(dto.status ? { status: dto.status } : {}),
        ...(dto.from || dto.to
          ? {
              startAt: {
                ...(dto.from ? { gte: new Date(dto.from) } : {}),
                ...(dto.to ? { lt: new Date(dto.to) } : {}),
              },
            }
          : {}),
      },
      include: appointmentInclude,
      orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
      take: dto.limit,
    });
    return this.response(lang, 'appointments.listed', { appointments });
  }

  async transition(
    lang: string,
    actor: AuthenticatedUser,
    applicationId: string,
    appointmentId: string,
    dto: TransitionAppointmentDto,
    panelId?: string,
  ) {
    const access = await this.access(actor, applicationId, panelId);
    const appointment = await this.prisma.capabilityAppointment.findFirst({
      where: {
        id: appointmentId,
        applicationId,
        capabilityId: access.installation.id,
      },
    });
    if (!appointment) this.notFound();
    const isProvider = appointment.providerMembershipId === access.membershipId;
    const isCustomer = appointment.customerMembershipId === access.membershipId;
    const moderator = this.canModerate(access);
    const next = this.nextStatus(appointment.status, dto.action);
    const config = this.config(access.installation.config);
    const now = new Date();
    if (
      dto.action === AppointmentTransitionAction.CONFIRM &&
      !isProvider &&
      !moderator
    )
      this.forbidden(
        'Only the provider or moderator can confirm an appointment.',
      );
    if (
      [
        AppointmentTransitionAction.CHECK_IN,
        AppointmentTransitionAction.COMPLETE,
        AppointmentTransitionAction.NO_SHOW,
      ].includes(dto.action) &&
      !isProvider &&
      !moderator
    )
      this.forbidden(
        'Only the provider or moderator can check in or close an appointment.',
      );
    if (
      dto.action === AppointmentTransitionAction.CANCEL &&
      !isProvider &&
      !isCustomer &&
      !moderator
    )
      this.forbidden(
        'Only participants or moderators can cancel an appointment.',
      );
    if (
      dto.action === AppointmentTransitionAction.CANCEL &&
      isCustomer &&
      !moderator
    ) {
      const windowMinutes = this.integer(config.cancellationWindowMinutes, 120);
      if (
        appointment.startAt.getTime() - now.getTime() <
        windowMinutes * 60_000
      )
        throw new ConflictException({
          code: 'APPOINTMENT_CANCELLATION_WINDOW_CLOSED',
          message: 'The customer cancellation window has closed.',
        });
    }
    if (dto.action === AppointmentTransitionAction.CHECK_IN) {
      const earlyMinutes = this.boundedInteger(
        config.checkInEarlyMinutes,
        30,
        0,
        1440,
      );
      const lateMinutes = this.boundedInteger(
        config.checkInLateMinutes,
        30,
        0,
        1440,
      );
      const earliest = appointment.startAt.getTime() - earlyMinutes * 60_000;
      const latest = appointment.endAt.getTime() + lateMinutes * 60_000;
      if (now.getTime() < earliest || now.getTime() > latest)
        throw new ConflictException({
          code: 'APPOINTMENT_CHECK_IN_WINDOW_CLOSED',
          message: `Check-in is allowed from ${earlyMinutes} minutes before the start until ${lateMinutes} minutes after the end.`,
        });
    }
    if (
      [
        AppointmentTransitionAction.COMPLETE,
        AppointmentTransitionAction.NO_SHOW,
      ].includes(dto.action) &&
      appointment.startAt.getTime() > now.getTime()
    )
      throw new ConflictException({
        code: 'APPOINTMENT_NOT_STARTED',
        message: 'A future appointment cannot be completed or marked no-show.',
      });
    const result = await this.prisma.$transaction(
      async (tx) => {
        const clinicalTransition = [
          AppointmentTransitionAction.CONFIRM,
          AppointmentTransitionAction.CHECK_IN,
          AppointmentTransitionAction.COMPLETE,
          AppointmentTransitionAction.NO_SHOW,
        ].includes(dto.action);
        if (
          clinicalTransition &&
          this.careRelationships.required(access.installation.config)
        ) {
          await this.lockAppointmentParticipants(tx, applicationId, [
            appointment.providerMembershipId,
            appointment.customerMembershipId,
          ]);
          await this.lockEligibleAppointmentParticipants(
            tx,
            applicationId,
            access.installation,
            appointment.providerMembershipId,
            appointment.customerMembershipId,
          );
        }
        const careProfiles = clinicalTransition
          ? await this.resolveCareProfiles(
              tx,
              access,
              applicationId,
              appointment.customerMembershipId,
              appointment.providerMembershipId,
              appointment.startAt,
            )
          : {};
        const updated = await tx.capabilityAppointment.updateMany({
          where: {
            id: appointment.id,
            applicationId,
            capabilityId: access.installation.id,
            version: dto.version,
            status: appointment.status,
          },
          data: {
            status: next,
            ...careProfiles,
            notes: dto.notes?.trim() || appointment.notes,
            ...(next === AppointmentStatus.CANCELLED
              ? {
                  cancellationReason: dto.reason?.trim() || null,
                  cancelledBy: actor.id,
                  cancelledAt: now,
                }
              : {}),
            version: { increment: 1 },
          },
        });
        if (updated.count !== 1) this.versionConflict();
        const transitioned = await tx.capabilityAppointment.findUniqueOrThrow({
          where: { id: appointment.id },
          include: appointmentInclude,
        });
        await this.recordAppointmentCommand(tx, {
          actorId: actor.id,
          workspaceId: access.workspaceId,
          applicationId,
          appointmentId: transitioned.id,
          action: `APPLICATION_CAPABILITY_APPOINTMENT_${dto.action}`,
          eventType: 'application.capability.appointment.transitioned.v1',
          oldValue: this.appointmentSnapshot(appointment),
          newValue: this.appointmentSnapshot(transitioned),
          payload: {
            command: dto.action,
            reason: dto.reason?.trim() || null,
            oldStatus: appointment.status,
            newStatus: transitioned.status,
          },
        });
        return transitioned;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
    return this.response(lang, 'appointment.updated', { appointment: result });
  }

  private async recordAppointmentCommand(
    tx: Prisma.TransactionClient,
    input: {
      actorId: string;
      workspaceId: string;
      applicationId: string;
      appointmentId: string;
      action: string;
      eventType: string;
      oldValue?: Prisma.InputJsonValue;
      newValue: Prisma.InputJsonValue;
      payload: Prisma.InputJsonObject;
    },
  ) {
    await Promise.all([
      this.mutations.audit(tx, {
        actorId: input.actorId,
        workspaceId: input.workspaceId,
        applicationId: input.applicationId,
        action: input.action,
        resource: 'CapabilityAppointment',
        resourceId: input.appointmentId,
        oldValue: input.oldValue,
        newValue: input.newValue,
      }),
      this.mutations.event(
        tx,
        input.eventType,
        'CapabilityAppointment',
        input.appointmentId,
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

  private appointmentSnapshot(appointment: {
    id: string;
    providerMembershipId: string;
    customerMembershipId: string;
    practitionerProfileId: string | null;
    patientProfileId: string | null;
    startAt: Date;
    endAt: Date;
    timezone: string;
    status: AppointmentStatus;
    reason: string | null;
    notes: string | null;
    cancellationReason: string | null;
    cancelledBy: string | null;
    cancelledAt: Date | null;
    version: number;
  }): Prisma.InputJsonObject {
    return {
      id: appointment.id,
      providerMembershipId: appointment.providerMembershipId,
      customerMembershipId: appointment.customerMembershipId,
      practitionerProfileId: appointment.practitionerProfileId,
      patientProfileId: appointment.patientProfileId,
      startAt: appointment.startAt.toISOString(),
      endAt: appointment.endAt.toISOString(),
      timezone: appointment.timezone,
      status: appointment.status,
      reason: appointment.reason,
      notes: appointment.notes,
      cancellationReason: appointment.cancellationReason,
      cancelledBy: appointment.cancelledBy,
      cancelledAt: appointment.cancelledAt?.toISOString() ?? null,
      version: appointment.version,
    };
  }

  private async emit(
    eventType: string,
    aggregateType: string,
    aggregateId: string,
    applicationId: string,
    workspaceId: string,
    actorId: string,
    extra: Record<string, unknown> = {},
  ) {
    await this.prisma.outboxEvent.create({
      data: {
        eventType,
        aggregateType,
        aggregateId,
        payload: {
          applicationId,
          workspaceId,
          actorId,
          ...extra,
        },
      },
    });
  }

  private async access(
    actor: AuthenticatedUser,
    applicationId: string,
    panelId?: string,
  ): Promise<AppointmentAccess> {
    const installation = await this.runtime.requireActive(
      actor,
      applicationId,
      this.capabilityKey,
      { panelId },
    );
    const [membership, application] = await Promise.all([
      this.prisma.applicationMembership.findFirst({
        where: {
          applicationId,
          userId: actor.id,
          status: ApplicationMembershipStatus.ACTIVE,
          deletedAt: null,
          user: { isActive: true, deletedAt: null },
        },
        select: {
          id: true,
          role: true,
          roles: { select: { roleId: true } },
        },
      }),
      this.prisma.application.findFirst({
        where: { id: applicationId, deletedAt: null },
        select: { workspaceId: true },
      }),
    ]);
    if (!application) this.notFound();
    const roleIds = new Set(
      membership?.roles.map(({ roleId }) => roleId) ?? [],
    );
    return {
      installation,
      membershipId: membership?.id,
      owner: actor.isRoot || membership?.role === ApplicationMemberRole.OWNER,
      scopes: new Set(
        installation.roleBindings
          .filter(({ roleId }) => roleIds.has(roleId))
          .map(({ scope }) => scope),
      ),
      workspaceId: application.workspaceId,
    };
  }

  private async assertProviderMembership(
    client: Prisma.TransactionClient | PrismaService,
    applicationId: string,
    installation: RuntimeInstallation,
    membershipId: string,
  ) {
    const providerRoleIds = this.bindingRoleIds(
      installation,
      CapabilityAudienceScope.INITIATOR,
    );
    const count = await client.applicationMembership.count({
      where: {
        id: membershipId,
        applicationId,
        status: ApplicationMembershipStatus.ACTIVE,
        deletedAt: null,
        user: { isActive: true, deletedAt: null },
        roles: { some: { roleId: { in: providerRoleIds } } },
      },
    });
    if (count !== 1) this.invalidProvider();
  }

  private async resolveCareProfiles(
    client: Prisma.TransactionClient | PrismaService,
    access: AppointmentAccess,
    applicationId: string,
    patientMembershipId: string,
    practitionerMembershipId: string,
    effectiveAt: Date,
  ): Promise<{
    patientProfileId?: string;
    practitionerProfileId?: string;
  }> {
    if (!this.careRelationships.required(access.installation.config)) return {};
    if (this.canModerate(access)) {
      const { patient, practitioner } =
        await this.careRelationships.requireProfiles(
          applicationId,
          patientMembershipId,
          practitionerMembershipId,
          client,
          true,
        );
      return {
        patientProfileId: patient.id,
        practitionerProfileId: practitioner.id,
      };
    }
    const relationship = await this.careRelationships.requireRelationship(
      applicationId,
      patientMembershipId,
      practitionerMembershipId,
      effectiveAt,
      client,
      true,
    );
    return {
      patientProfileId: relationship.patientProfileId,
      practitionerProfileId: relationship.practitionerProfileId,
    };
  }

  private invalidProvider(): never {
    throw new BadRequestException({
      code: 'APPOINTMENT_PROVIDER_INVALID',
      message: 'The selected provider is not an active provider member.',
    });
  }

  private assertFutureSlot(startAt: Date) {
    const now = Date.now();
    if (!Number.isFinite(startAt.getTime()) || startAt.getTime() <= now)
      throw new BadRequestException({
        code: 'APPOINTMENT_START_MUST_BE_FUTURE',
        message: 'Appointment start time must be in the future.',
      });
    if (startAt.getTime() > now + 366 * 24 * 60 * 60_000)
      throw new BadRequestException({
        code: 'APPOINTMENT_TOO_FAR_IN_FUTURE',
        message: 'Appointments can be booked at most 366 days in advance.',
      });
  }

  private async lockAppointmentParticipants(
    tx: Prisma.TransactionClient,
    applicationId: string,
    membershipIds: string[],
  ) {
    for (const membershipId of [...new Set(membershipIds)].sort())
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`${applicationId}:appointment:${membershipId}`})) IS NULL AS locked`;
  }

  private async lockEligibleAppointmentParticipants(
    tx: Prisma.TransactionClient,
    applicationId: string,
    installation: RuntimeInstallation,
    providerMembershipId: string,
    customerMembershipId: string,
  ) {
    const membershipIds = [providerMembershipId, customerMembershipId].sort();
    const memberships = await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`
        SELECT membership."id"
        FROM "ApplicationMembership" AS membership
        INNER JOIN "User" AS principal
          ON principal."id" = membership."userId"
        WHERE membership."applicationId" = ${applicationId}::uuid
          AND membership."id" IN (${Prisma.join(membershipIds)})
          AND membership."status" = 'ACTIVE'
          AND membership."deletedAt" IS NULL
          AND principal."isActive" = TRUE
          AND principal."deletedAt" IS NULL
        FOR SHARE OF membership, principal
      `,
    );
    const lockedMembershipIds = new Set(memberships.map(({ id }) => id));
    if (
      !lockedMembershipIds.has(providerMembershipId) ||
      !lockedMembershipIds.has(customerMembershipId)
    )
      throw new ConflictException({
        code: 'APPOINTMENT_PARTICIPANT_INACTIVE',
        message:
          'The provider and customer must remain active application members.',
      });

    const providerRoleIds = this.bindingRoleIds(
      installation,
      CapabilityAudienceScope.INITIATOR,
    );
    if (!providerRoleIds.length) this.invalidProvider();
    const assignments = await tx.$queryRaw<Array<{ roleId: string }>>(
      Prisma.sql`
        SELECT assignment."roleId"
        FROM "ApplicationRoleAssignment" AS assignment
        WHERE assignment."membershipId" = ${providerMembershipId}::uuid
          AND assignment."roleId" IN (${Prisma.join(providerRoleIds)})
        FOR SHARE OF assignment
      `,
    );
    if (!assignments.length) this.invalidProvider();
  }

  private async assertAppointmentSlotFree(
    tx: Prisma.TransactionClient,
    applicationId: string,
    providerMembershipId: string,
    customerMembershipId: string,
    startAt: Date,
    endAt: Date,
    excludeAppointmentId?: string,
  ) {
    const conflict = await tx.capabilityAppointment.findFirst({
      where: {
        applicationId,
        status: { in: this.reservedStatuses() },
        ...(excludeAppointmentId ? { id: { not: excludeAppointmentId } } : {}),
        startAt: { lt: endAt },
        endAt: { gt: startAt },
        OR: [{ providerMembershipId }, { customerMembershipId }],
      },
      select: { id: true },
    });
    if (conflict)
      throw new ConflictException({
        code: 'APPOINTMENT_TIME_CONFLICT',
        message:
          'The provider or customer already has an overlapping appointment.',
      });
  }

  private async assertAvailability(
    client: Prisma.TransactionClient,
    capabilityId: string,
    providerMembershipId: string,
    startAt: Date,
    endAt: Date,
    timezone: string,
    slotMinutes: number,
  ) {
    const start = this.localParts(startAt, timezone);
    const end = this.localParts(endAt, timezone);
    const expectedEndMinute = start.minute + slotMinutes;
    if (expectedEndMinute > 1440)
      throw new BadRequestException({
        code: 'APPOINTMENT_SLOT_CROSSES_DAY',
        message: 'An appointment slot cannot cross a local calendar day.',
      });
    const expectedEndDate =
      expectedEndMinute === 1440
        ? this.addCalendarDays(start.date, 1)
        : start.date;
    if (end.date !== expectedEndDate || end.minute !== expectedEndMinute % 1440)
      throw new ConflictException({
        code: 'APPOINTMENT_SLOT_BOUNDARY_INVALID',
        message:
          'The requested instant does not map to a generated local-time slot.',
      });
    const availability =
      await client.capabilityAppointmentAvailability.findFirst({
        where: {
          capabilityId,
          providerMembershipId,
          weekday: start.weekday,
          isActive: true,
          startMinute: { lte: start.minute },
          endMinute: { gte: expectedEndMinute },
        },
        orderBy: { startMinute: 'asc' },
      });
    if (!availability)
      throw new ConflictException({
        code: 'APPOINTMENT_OUTSIDE_AVAILABILITY',
        message: 'The requested slot is outside provider availability.',
      });
    if ((start.minute - availability.startMinute) % slotMinutes !== 0)
      throw new ConflictException({
        code: 'APPOINTMENT_SLOT_MISALIGNED',
        message: 'The requested start time is not aligned to a valid slot.',
      });
  }

  private async lockAvailability(
    tx: Prisma.TransactionClient,
    capabilityId: string,
    providerMembershipId: string,
    weekday: number,
  ) {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`${capabilityId}:availability:${providerMembershipId}:${weekday}`})) IS NULL AS locked`;
  }

  private async assertAvailabilityRangeFree(
    tx: Prisma.TransactionClient,
    capabilityId: string,
    providerMembershipId: string,
    weekday: number,
    startMinute: number,
    endMinute: number,
    excludeId?: string,
  ) {
    const conflict = await tx.capabilityAppointmentAvailability.findFirst({
      where: {
        capabilityId,
        providerMembershipId,
        weekday,
        isActive: true,
        startMinute: { lt: endMinute },
        endMinute: { gt: startMinute },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });
    if (conflict)
      throw new ConflictException({
        code: 'APPOINTMENT_AVAILABILITY_CONFLICT',
        message: 'Provider availability ranges cannot overlap.',
      });
  }

  private localParts(date: Date, timezone: string) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
    const value = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((part) => part.type === type)?.value ?? '';
    const weekdays: Record<string, number> = {
      Sun: 0,
      Mon: 1,
      Tue: 2,
      Wed: 3,
      Thu: 4,
      Fri: 5,
      Sat: 6,
    };
    return {
      weekday: weekdays[value('weekday')],
      minute: Number(value('hour')) * 60 + Number(value('minute')),
      date: `${value('year')}-${value('month')}-${value('day')}`,
    };
  }

  private calendarDate(value: string): string {
    const parsed = new Date(`${value}T12:00:00.000Z`);
    if (
      Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== value
    )
      throw new BadRequestException({
        code: 'APPOINTMENT_SLOT_DATE_INVALID',
        message: 'The requested appointment date is invalid.',
      });
    return value;
  }

  private addCalendarDays(value: string, days: number): string {
    const date = new Date(`${value}T12:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  }

  private zonedInstant(
    date: string,
    minute: number,
    timezone: string,
  ): Date | null {
    const [year, month, day] = date.split('-').map(Number);
    const expected = Date.UTC(
      year,
      month - 1,
      day,
      Math.floor(minute / 60),
      minute % 60,
    );
    let instant = expected;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const local = this.localParts(new Date(instant), timezone);
      const [localYear, localMonth, localDay] = local.date
        .split('-')
        .map(Number);
      const represented = Date.UTC(
        localYear,
        localMonth - 1,
        localDay,
        Math.floor(local.minute / 60),
        local.minute % 60,
      );
      const correction = expected - represented;
      if (correction === 0) break;
      instant += correction;
    }
    const result = new Date(instant);
    const local = this.localParts(result, timezone);
    return local.date === date && local.minute === minute ? result : null;
  }

  private bindingRoleIds(
    installation: RuntimeInstallation,
    scope: CapabilityAudienceScope,
  ): string[] {
    return installation.roleBindings
      .filter((binding) => binding.scope === scope)
      .map(({ roleId }) => roleId);
  }

  private canModerate(access: AppointmentAccess): boolean {
    return access.owner || access.scopes.has(CapabilityAudienceScope.MODERATOR);
  }

  private reservedStatuses(): AppointmentStatus[] {
    return [
      AppointmentStatus.PENDING,
      AppointmentStatus.CONFIRMED,
      AppointmentStatus.CHECKED_IN,
    ];
  }

  private reschedulableStatuses(): AppointmentStatus[] {
    return [AppointmentStatus.PENDING, AppointmentStatus.CONFIRMED];
  }

  private nextStatus(
    current: AppointmentStatus,
    action: AppointmentTransitionAction,
  ): AppointmentStatus {
    const transitions: Record<
      AppointmentStatus,
      Partial<Record<AppointmentTransitionAction, AppointmentStatus>>
    > = {
      PENDING: {
        CONFIRM: AppointmentStatus.CONFIRMED,
        CANCEL: AppointmentStatus.CANCELLED,
      },
      CONFIRMED: {
        CHECK_IN: AppointmentStatus.CHECKED_IN,
        CANCEL: AppointmentStatus.CANCELLED,
        NO_SHOW: AppointmentStatus.NO_SHOW,
      },
      CHECKED_IN: {
        COMPLETE: AppointmentStatus.COMPLETED,
      },
      CANCELLED: {},
      COMPLETED: {},
      NO_SHOW: {},
    };
    const next = transitions[current][action];
    if (!next)
      throw new ConflictException({
        code: 'APPOINTMENT_TRANSITION_INVALID',
        message: `Appointment cannot transition from ${current} using ${action}.`,
      });
    return next;
  }

  private assertRange(startMinute: number, endMinute: number) {
    if (startMinute >= endMinute)
      throw new BadRequestException({
        code: 'APPOINTMENT_AVAILABILITY_RANGE_INVALID',
        message: 'Availability start must be before end.',
      });
  }

  private config(value: Prisma.JsonValue): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value
      : {};
  }

  private timezone(value: unknown): string {
    return typeof value === 'string' && value ? value : 'UTC';
  }

  private integer(value: unknown, fallback: number): number {
    return Number.isInteger(value) ? Number(value) : fallback;
  }

  private boundedInteger(
    value: unknown,
    fallback: number,
    minimum: number,
    maximum: number,
  ): number {
    const resolved = this.integer(value, fallback);
    return resolved >= minimum && resolved <= maximum ? resolved : fallback;
  }

  private appointmentSlotMinutes(value: unknown): number {
    const minutes = this.integer(value, 30);
    return minutes >= 5 && minutes <= 240 ? minutes : 30;
  }

  private response(
    lang: string,
    action: string,
    data: Record<string, unknown>,
  ) {
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'capabilities.runtime.appointments.completed',
      service: 'appointments',
      domain: 'application-capabilities',
      data: { action, ...data },
    });
  }

  private forbidden(message: string): never {
    throw new ForbiddenException({
      code: 'APPOINTMENT_ACCESS_FORBIDDEN',
      message,
    });
  }

  private notFound(): never {
    throw new NotFoundException({
      code: 'APPOINTMENT_NOT_FOUND',
      message: 'Appointment resource was not found.',
    });
  }

  private versionConflict(): never {
    throw new ConflictException({
      code: 'APPOINTMENT_VERSION_CONFLICT',
      message: 'Appointment resource changed after it was loaded.',
    });
  }
}
