import { NotificationAudience, NotificationType } from '@prisma/client';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { NOTIFICATION_TEMPLATE_KEYS } from '@/modules/notifications/templates/notification-templates';

export class SendNotificationDto {
  @ApiPropertyOptional({
    enum: NOTIFICATION_TEMPLATE_KEYS,
    description: 'Optional template key that prefills title/body/type',
  })
  @IsOptional()
  @IsEnum(NOTIFICATION_TEMPLATE_KEYS)
  templateKey?: (typeof NOTIFICATION_TEMPLATE_KEYS)[number];

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'string' },
    description: 'Template variables such as workspaceName, title, body',
  })
  @IsOptional()
  @IsObject()
  templateVars?: Record<string, string>;

  @ApiPropertyOptional({ maxLength: 160 })
  @ValidateIf((dto: SendNotificationDto) => !dto.templateKey || !!dto.title)
  @IsString()
  @MaxLength(160)
  title?: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @ValidateIf((dto: SendNotificationDto) => !dto.templateKey || !!dto.message)
  @IsString()
  @MaxLength(2000)
  message?: string;

  @ApiPropertyOptional({
    enum: NotificationType,
    default: NotificationType.INFO,
  })
  @IsOptional()
  @IsEnum(NotificationType)
  type?: NotificationType;

  @ApiProperty({ enum: NotificationAudience })
  @IsEnum(NotificationAudience)
  audience!: NotificationAudience;

  @ApiPropertyOptional({ type: [String], maxItems: 500 })
  @ValidateIf(
    (dto: SendNotificationDto) =>
      dto.audience === NotificationAudience.SELECTED,
  )
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsUUID('4', { each: true })
  userIds?: string[];

  @ApiPropertyOptional({ example: '/studio/workspaces' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Matches(/^\/(?!\/)/, {
    message: 'actionUrl must be an internal absolute path',
  })
  actionUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}
