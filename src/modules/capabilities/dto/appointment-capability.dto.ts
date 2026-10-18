import { AppointmentStatus } from '@prisma/client';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsISO8601,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateAppointmentAvailabilityDto {
  @ApiPropertyOptional({ description: 'Defaults to the current membership.' })
  @IsOptional()
  @IsUUID()
  providerMembershipId?: string;

  @ApiProperty({ minimum: 0, maximum: 6, description: '0 is Sunday.' })
  @IsInt()
  @Min(0)
  @Max(6)
  weekday!: number;

  @ApiProperty({ minimum: 0, maximum: 1439 })
  @IsInt()
  @Min(0)
  @Max(1439)
  startMinute!: number;

  @ApiProperty({ minimum: 1, maximum: 1440 })
  @IsInt()
  @Min(1)
  @Max(1440)
  endMinute!: number;
}

export class UpdateAppointmentAvailabilityDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  version!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ minimum: 0, maximum: 1439 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1439)
  startMinute?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 1440 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1440)
  endMinute?: number;
}

export class BookAppointmentDto {
  @ApiProperty()
  @IsUUID()
  providerMembershipId!: string;

  @ApiProperty({ example: '2026-08-05T10:00:00.000Z' })
  @IsISO8601({ strict: true })
  startAt!: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export enum AppointmentTransitionAction {
  CONFIRM = 'CONFIRM',
  CHECK_IN = 'CHECK_IN',
  CANCEL = 'CANCEL',
  COMPLETE = 'COMPLETE',
  NO_SHOW = 'NO_SHOW',
}

export class TransitionAppointmentDto {
  @ApiProperty({ enum: AppointmentTransitionAction })
  @IsEnum(AppointmentTransitionAction)
  action!: AppointmentTransitionAction;

  @ApiProperty()
  @IsInt()
  @Min(1)
  version!: number;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class AppointmentRuntimeQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  panelId?: string;
}

export class ListAppointmentSlotsDto extends AppointmentRuntimeQueryDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  providerMembershipId!: string;

  @ApiProperty({
    example: '2026-08-05',
    description: 'Calendar date in the capability timezone.',
    pattern: '^\\d{4}-\\d{2}-\\d{2}$',
  })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date!: string;

  @ApiPropertyOptional({
    description:
      'Appointment being rescheduled. Its own reservation is excluded and its customer is used for conflict checks.',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  appointmentId?: string;
}

export class RescheduleAppointmentDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;

  @ApiPropertyOptional({
    description: 'Defaults to the appointment current provider.',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  providerMembershipId?: string;

  @ApiProperty({
    example: '2026-08-05T10:00:00.000Z',
    format: 'date-time',
  })
  @IsISO8601({ strict: true })
  startAt!: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class ListAppointmentsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  panelId?: string;

  @ApiPropertyOptional({ enum: AppointmentStatus })
  @IsOptional()
  @IsEnum(AppointmentStatus)
  status?: AppointmentStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601({ strict: true })
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601({ strict: true })
  to?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 25 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 25;
}
