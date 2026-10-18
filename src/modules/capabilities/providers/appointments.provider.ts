import { Injectable, OnModuleInit } from '@nestjs/common';
import type {
  CapabilityProvider,
  CapabilityProviderContext,
  CapabilityProviderEligibilityContext,
  CapabilityValidationIssue,
} from '@/modules/capabilities/interfaces/capability-provider.interface';
import { CapabilityRegistryService } from '@/modules/capabilities/services/capability-registry.service';

@Injectable()
export class AppointmentsProvider implements CapabilityProvider, OnModuleInit {
  readonly key = 'scheduling.appointments';
  readonly version = 1;

  constructor(private readonly registry: CapabilityRegistryService) {}

  onModuleInit(): void {
    this.registry.registerProvider(this);
  }

  validateConfig(config: Record<string, unknown>): CapabilityValidationIssue[] {
    const issues: CapabilityValidationIssue[] = [];
    if (!this.validTimezone(config.timezone))
      issues.push({
        path: 'config.timezone',
        code: 'CAPABILITY_APPOINTMENT_TIMEZONE_INVALID',
        message: 'timezone must be a valid IANA timezone.',
      });
    if (!this.integer(config.slotMinutes, 15, 240))
      issues.push({
        path: 'config.slotMinutes',
        code: 'CAPABILITY_APPOINTMENT_SLOT_INVALID',
        message: 'slotMinutes must be an integer between 15 and 240.',
      });
    if (!this.integer(config.cancellationWindowMinutes, 0, 10080))
      issues.push({
        path: 'config.cancellationWindowMinutes',
        code: 'CAPABILITY_APPOINTMENT_CANCELLATION_WINDOW_INVALID',
        message:
          'cancellationWindowMinutes must be an integer between 0 and 10080.',
      });
    if (
      config.checkInEarlyMinutes !== undefined &&
      !this.integer(config.checkInEarlyMinutes, 0, 1440)
    )
      issues.push({
        path: 'config.checkInEarlyMinutes',
        code: 'CAPABILITY_APPOINTMENT_CHECK_IN_EARLY_INVALID',
        message: 'checkInEarlyMinutes must be an integer between 0 and 1440.',
      });
    if (
      config.checkInLateMinutes !== undefined &&
      !this.integer(config.checkInLateMinutes, 0, 1440)
    )
      issues.push({
        path: 'config.checkInLateMinutes',
        code: 'CAPABILITY_APPOINTMENT_CHECK_IN_LATE_INVALID',
        message: 'checkInLateMinutes must be an integer between 0 and 1440.',
      });
    if (
      config.requireCareRelationship !== undefined &&
      typeof config.requireCareRelationship !== 'boolean'
    )
      issues.push({
        path: 'config.requireCareRelationship',
        code: 'CAPABILITY_APPOINTMENT_CARE_RELATIONSHIP_INVALID',
        message: 'requireCareRelationship must be a boolean.',
      });
    return issues;
  }

  validateEligibility(
    context: CapabilityProviderEligibilityContext,
  ): CapabilityValidationIssue[] {
    const initiators = new Set(
      context.roleBindings
        .filter(({ scope }) => scope === 'INITIATOR')
        .map(({ roleId }) => roleId),
    );
    const participants = new Set(
      context.roleBindings
        .filter(({ scope }) => scope === 'PARTICIPANT')
        .map(({ roleId }) => roleId),
    );
    const issues: CapabilityValidationIssue[] = [];
    if (!initiators.size)
      issues.push({
        path: 'roleBindings',
        code: 'CAPABILITY_APPOINTMENT_PROVIDER_ROLE_REQUIRED',
        message: 'At least one INITIATOR provider role is required.',
      });
    if (!participants.size)
      issues.push({
        path: 'roleBindings',
        code: 'CAPABILITY_APPOINTMENT_CUSTOMER_ROLE_REQUIRED',
        message: 'At least one PARTICIPANT customer role is required.',
      });
    if ([...initiators].some((roleId) => participants.has(roleId)))
      issues.push({
        path: 'roleBindings',
        code: 'CAPABILITY_APPOINTMENT_ROLE_SCOPE_CONFLICT',
        message:
          'A role cannot be both INITIATOR and PARTICIPANT for one installation.',
      });
    return issues;
  }

  manifest(context: CapabilityProviderContext) {
    return {
      provider: 'smartweb.native.appointments',
      timezone: this.timezone(context.config.timezone),
      slotMinutes: this.number(context.config.slotMinutes, 30),
      cancellationWindowMinutes: this.number(
        context.config.cancellationWindowMinutes,
        120,
      ),
      checkInEarlyMinutes: this.number(context.config.checkInEarlyMinutes, 30),
      checkInLateMinutes: this.number(context.config.checkInLateMinutes, 30),
      requireCareRelationship: context.config.requireCareRelationship === true,
      supportsAvailability: true,
      preventsParticipantOverlap: true,
      endpoints: {
        providers: `/applications/${context.applicationId}/runtime/capabilities/${this.key}/providers`,
        availability: `/applications/${context.applicationId}/runtime/capabilities/${this.key}/availability`,
        appointments: `/applications/${context.applicationId}/runtime/capabilities/${this.key}/appointments`,
        slots: `/applications/${context.applicationId}/runtime/capabilities/${this.key}/slots`,
      },
    };
  }

  bootstrap(context: CapabilityProviderContext) {
    return this.manifest(context);
  }

  private validTimezone(value: unknown): boolean {
    if (typeof value !== 'string' || !value.trim()) return false;
    try {
      Intl.DateTimeFormat('en-US', { timeZone: value }).format();
      return true;
    } catch {
      return false;
    }
  }

  private integer(value: unknown, min: number, max: number): boolean {
    return (
      Number.isInteger(value) && Number(value) >= min && Number(value) <= max
    );
  }

  private timezone(value: unknown): string {
    return this.validTimezone(value) ? String(value) : 'UTC';
  }

  private number(value: unknown, fallback: number): number {
    return Number.isInteger(value) ? Number(value) : fallback;
  }
}
