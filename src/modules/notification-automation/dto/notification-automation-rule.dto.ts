import {
  NotificationAutomationTrigger,
  NotificationAutomationRunStatus,
} from '@prisma/client';
import { PartialType } from '@nestjs/swagger';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { NOTIFICATION_TEMPLATE_KEYS } from '@/modules/notifications/templates/notification-templates';

export class CreateNotificationAutomationRuleDto {
  @ApiProperty({ maxLength: 120 })
  @IsString()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty({ enum: NotificationAutomationTrigger })
  @IsEnum(NotificationAutomationTrigger)
  trigger!: NotificationAutomationTrigger;

  @ApiProperty({ enum: NOTIFICATION_TEMPLATE_KEYS })
  @IsEnum(NOTIFICATION_TEMPLATE_KEYS)
  templateKey!: (typeof NOTIFICATION_TEMPLATE_KEYS)[number];

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  sendInApp?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  sendEmail?: boolean;

  @ApiPropertyOptional({ default: 60, minimum: 5, maximum: 10080 })
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(10080)
  intervalMinutes?: number;

  @ApiPropertyOptional({ default: 1440, minimum: 5, maximum: 43200 })
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(43200)
  cooldownMinutes?: number;

  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;
}

export class UpdateNotificationAutomationRuleDto extends PartialType(
  CreateNotificationAutomationRuleDto,
) {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class ListNotificationAutomationRunsDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;

  @ApiPropertyOptional({ enum: NotificationAutomationRunStatus })
  @IsOptional()
  @IsEnum(NotificationAutomationRunStatus)
  status?: NotificationAutomationRunStatus;
}

export class NotificationAutomationRuleIdDto {
  @ApiProperty()
  @IsUUID()
  id!: string;
}
