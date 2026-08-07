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
} from '@prisma/client';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';
import { PrismaService } from '@/database/prisma.service';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  AppointmentTransitionAction,
  BookAppointmentDto,
  CreateAppointmentAvailabilityDto,
  ListAppointmentsDto,
  TransitionAppointmentDto,
  UpdateAppointmentAvailabilityDto,
} from '@/modules/capabilities/dto/appointment-capability.dto';
import { CapabilityRuntimeService } from '@/modules/capabilities/services/capability-runtime.service';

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
    const providers = await this.prisma.applicationMembership.findMany({
      where: {
        applicationId,
        status: ApplicationMembershipStatus.ACTIVE,
        deletedAt: null,
        roles: { some: { roleId: { in: providerRoleIds } } },
      },
      select: {
        ...memberSummary,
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
      applicationId,
      access.installation,
      providerMembershipId,
    );
    const config = this.config(access.installation.config);
    const availability = await this.prisma.$transaction(
      async (tx) => {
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
      applicationId,
      access.installation,
      dto.providerMembershipId,
    );
    const config = this.config(access.installation.config);
    const startAt = new Date(dto.startAt);
    const slotMinutes = this.integer(config.slotMinutes, 30);
    const endAt = new Date(startAt.getTime() + slotMinutes * 60_000);
    if (startAt.getTime() <= Date.now())
      throw new BadRequestException({
        code: 'APPOINTMENT_START_MUST_BE_FUTURE',
        message: 'Appointment start time must be in the future.',
      });
    if (startAt.getTime() > Date.now() + 366 * 24 * 60 * 60_000)
      throw new BadRequestException({
        code: 'APPOINTMENT_TOO_FAR_IN_FUTURE',
        message: 'Appointments can be booked at most 366 days in advance.',
      });
    await this.assertAvailability(
      access.installation.id,
      dto.providerMembershipId,
      startAt,
      endAt,
      this.timezone(config.timezone),
      slotMinutes,
    );
    const appointment = await this.prisma.$transaction(
      async (tx) => {
        const lockKeys = [
          dto.providerMembershipId,
          access.membershipId!,
        ].sort();
        for (const key of lockKeys)
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`${applicationId}:appointment:${key}`})) IS NULL AS locked`;
        const conflict = await tx.capabilityAppointment.findFirst({
          where: {
            applicationId,
            status: {
              in: [AppointmentStatus.PENDING, AppointmentStatus.CONFIRMED],
            },
            startAt: { lt: endAt },
            endAt: { gt: startAt },
            OR: [
              { providerMembershipId: dto.providerMembershipId },
              { customerMembershipId: access.membershipId },
            ],
          },
          select: { id: true },
        });
        if (conflict)
          throw new ConflictException({
            code: 'APPOINTMENT_TIME_CONFLICT',
            message:
              'The provider or customer already has an overlapping appointment.',
          });
        return tx.capabilityAppointment.create({
          data: {
            applicationId,
            capabilityId: access.installation.id,
            providerMembershipId: dto.providerMembershipId,
            customerMembershipId: access.membershipId!,
            startAt,
            endAt,
            timezone: this.timezone(config.timezone),
            reason: dto.reason?.trim() || null,
            createdBy: actor.id,
          },
          include: appointmentInclude,
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
    await this.emit(
      'application.capability.appointment.booked.v1',
      'CapabilityAppointment',
      appointment.id,
      applicationId,
      access.workspaceId,
      actor.id,
      { status: appointment.status },
    );
    return this.response(lang, 'appointment.booked', { appointment });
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
        AppointmentTransitionAction.COMPLETE,
        AppointmentTransitionAction.NO_SHOW,
      ].includes(dto.action) &&
      !isProvider &&
      !moderator
    )
      this.forbidden(
        'Only the provider or moderator can close an appointment.',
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
      const config = this.config(access.installation.config);
      const windowMinutes = this.integer(config.cancellationWindowMinutes, 120);
      if (appointment.startAt.getTime() - Date.now() < windowMinutes * 60_000)
        throw new ConflictException({
          code: 'APPOINTMENT_CANCELLATION_WINDOW_CLOSED',
          message: 'The customer cancellation window has closed.',
        });
    }
    if (
      [
        AppointmentTransitionAction.COMPLETE,
        AppointmentTransitionAction.NO_SHOW,
      ].includes(dto.action) &&
      appointment.startAt.getTime() > Date.now()
    )
      throw new ConflictException({
        code: 'APPOINTMENT_NOT_STARTED',
        message: 'A future appointment cannot be completed or marked no-show.',
      });
    const updated = await this.prisma.capabilityAppointment.updateMany({
      where: {
        id: appointment.id,
        version: dto.version,
        status: appointment.status,
      },
      data: {
        status: next,
        notes: dto.notes?.trim() || appointment.notes,
        ...(next === AppointmentStatus.CANCELLED
          ? {
              cancellationReason: dto.reason?.trim() || null,
              cancelledBy: actor.id,
              cancelledAt: new Date(),
            }
          : {}),
        version: { increment: 1 },
      },
    });
    if (updated.count !== 1) this.versionConflict();
    const result = await this.prisma.capabilityAppointment.findUniqueOrThrow({
      where: { id: appointment.id },
      include: appointmentInclude,
    });
    await this.emit(
      'application.capability.appointment.updated.v1',
      'CapabilityAppointment',
      result.id,
      applicationId,
      access.workspaceId,
      actor.id,
      { status: result.status, action: dto.action },
    );
    return this.response(lang, 'appointment.updated', { appointment: result });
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
    applicationId: string,
    installation: RuntimeInstallation,
    membershipId: string,
  ) {
    const providerRoleIds = this.bindingRoleIds(
      installation,
      CapabilityAudienceScope.INITIATOR,
    );
    const count = await this.prisma.applicationMembership.count({
      where: {
        id: membershipId,
        applicationId,
        status: ApplicationMembershipStatus.ACTIVE,
        deletedAt: null,
        roles: { some: { roleId: { in: providerRoleIds } } },
      },
    });
    if (count !== 1)
      throw new BadRequestException({
        code: 'APPOINTMENT_PROVIDER_INVALID',
        message: 'The selected provider is not an active provider member.',
      });
  }

  private async assertAvailability(
    capabilityId: string,
    providerMembershipId: string,
    startAt: Date,
    endAt: Date,
    timezone: string,
    slotMinutes: number,
  ) {
    const start = this.localParts(startAt, timezone);
    const end = this.localParts(endAt, timezone);
    if (start.date !== end.date)
      throw new BadRequestException({
        code: 'APPOINTMENT_SLOT_CROSSES_DAY',
        message: 'An appointment slot cannot cross a local calendar day.',
      });
    const availability =
      await this.prisma.capabilityAppointmentAvailability.findFirst({
        where: {
          capabilityId,
          providerMembershipId,
          weekday: start.weekday,
          isActive: true,
          startMinute: { lte: start.minute },
          endMinute: { gte: end.minute },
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
        CANCEL: AppointmentStatus.CANCELLED,
        COMPLETE: AppointmentStatus.COMPLETED,
        NO_SHOW: AppointmentStatus.NO_SHOW,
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
