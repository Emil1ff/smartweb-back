import { Transform, Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ApplicationCapabilityStatus,
  CapabilityAudienceScope,
} from '@prisma/client';
import {
  ArrayMaxSize,
  ArrayUnique,
  Equals,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class CapabilityRoleBindingDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  roleId!: string;

  @ApiProperty({ enum: CapabilityAudienceScope })
  @IsEnum(CapabilityAudienceScope)
  scope!: CapabilityAudienceScope;
}

export class ListApplicationCapabilitiesDto {
  @ApiPropertyOptional({ enum: ApplicationCapabilityStatus })
  @IsOptional()
  @IsEnum(ApplicationCapabilityStatus)
  status?: ApplicationCapabilityStatus;

  @ApiPropertyOptional({
    default: false,
    description: 'Include installations with the UNINSTALLED status.',
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === true || value === 'true') return true;
    if (value === false || value === 'false') return false;
    return value as unknown;
  })
  @IsBoolean()
  includeUninstalled = false;
}

export class InstallApplicationCapabilityDto {
  @ApiProperty({
    example: 'communication.video-calls',
    description: 'Immutable key from the capability catalog.',
  })
  @IsString()
  @Matches(/^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/)
  @MaxLength(120)
  capabilityKey!: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  displayName?: string;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description:
      'Non-secret provider configuration. Raw credentials, tokens and passwords are rejected.',
  })
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    maxItems: 100,
    description: 'Dashboard panels where the capability will be available.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  panelIds?: string[];

  @ApiPropertyOptional({
    type: [CapabilityRoleBindingDto],
    maxItems: 400,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(400)
  @ValidateNested({ each: true })
  @Type(() => CapabilityRoleBindingDto)
  roleBindings?: CapabilityRoleBindingDto[];
}

export class PreviewCapabilityEligibilityDto extends InstallApplicationCapabilityDto {}

export class UpdateApplicationCapabilityDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  displayName?: string;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description:
      'Complete non-secret provider configuration that replaces the current config.',
  })
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class ReplaceCapabilityBindingsDto {
  @ApiProperty({
    type: [String],
    format: 'uuid',
    maxItems: 100,
    description: 'Complete replacement set of dashboard panel bindings.',
  })
  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  panelIds!: string[];

  @ApiProperty({
    type: [CapabilityRoleBindingDto],
    maxItems: 400,
    description:
      'Complete replacement set of application-role audience bindings.',
  })
  @IsArray()
  @ArrayMaxSize(400)
  @ValidateNested({ each: true })
  @Type(() => CapabilityRoleBindingDto)
  roleBindings!: CapabilityRoleBindingDto[];

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class ChangeCapabilityStatusDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class PreviewCapabilityUninstallDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class UninstallApplicationCapabilityDto extends PreviewCapabilityUninstallDto {
  @ApiProperty({
    maxLength: 128,
    description:
      'Opaque impact token returned by the latest uninstall-preview request.',
  })
  @IsString()
  @MaxLength(128)
  impactToken!: string;

  @ApiProperty({
    example: 'UNINSTALL',
    description: 'Explicit destructive-action confirmation.',
  })
  @IsString()
  @Equals('UNINSTALL')
  confirmation!: 'UNINSTALL';
}

export class CapabilityRuntimeQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Current dashboard panel. When present, bindings and panel audience are enforced.',
  })
  @IsOptional()
  @IsUUID('4')
  panelId?: string;
}
