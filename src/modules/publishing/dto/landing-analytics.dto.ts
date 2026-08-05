import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

export enum PublicLandingEventType {
  PAGE_VIEW = 'PAGE_VIEW',
  CTA_CLICK = 'CTA_CLICK',
}

export enum PublicLandingActionType {
  SCROLL_SECTION = 'SCROLL_SECTION',
  NAVIGATE = 'NAVIGATE',
  AUTH_LOGIN = 'AUTH_LOGIN',
  AUTH_REGISTER = 'AUTH_REGISTER',
  OPEN_URL = 'OPEN_URL',
}

export class TrackLandingEventDto {
  @ApiProperty({ enum: PublicLandingEventType })
  @IsEnum(PublicLandingEventType)
  eventType!: PublicLandingEventType;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  componentKey?: string;

  @ApiPropertyOptional({ enum: PublicLandingActionType })
  @IsOptional()
  @IsEnum(PublicLandingActionType)
  actionType?: PublicLandingActionType;
}
