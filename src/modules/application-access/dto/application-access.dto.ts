import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ApplicationAccessMode,
  ApplicationMembershipStatus,
  ApplicationRegistrationMode,
  ApplicationRecordScope,
} from '@prisma/client';
import {
  ArrayUnique,
  IsArray,
  IsEmail,
  IsEnum,
  IsInt,
  IsIn,
  IsOptional,
  IsObject,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class PreviewApplicationAccessModeDto {
  @ApiProperty({ enum: ApplicationAccessMode })
  @IsEnum(ApplicationAccessMode)
  targetMode!: ApplicationAccessMode;
}

export class UpdateApplicationRegistrationDto {
  @ApiProperty({ enum: ApplicationRegistrationMode })
  @IsEnum(ApplicationRegistrationMode)
  registrationMode!: ApplicationRegistrationMode;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description:
      'Audience role assigned to public registrants in a multi-panel RBAC application. The role must expose exactly one active panel.',
  })
  @IsOptional()
  @IsUUID('4')
  audienceRoleId?: string | null;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class ChangeApplicationAccessModeDto extends PreviewApplicationAccessModeDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @ApiProperty({
    description: 'Opaque token returned by the preview endpoint.',
  })
  @IsString()
  @MaxLength(128)
  impactToken!: string;

  @ApiProperty({ example: 'ENABLE_RBAC' })
  @IsString()
  @MaxLength(32)
  confirmation!: string;
}

export class CreateApplicationInvitationDto {
  @ApiProperty({ example: 'member@example.com' })
  @IsEmail()
  @MaxLength(320)
  email!: string;

  @ApiPropertyOptional({ default: 72, minimum: 1, maximum: 168 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(168)
  expiresInHours = 72;
}

export class AcceptApplicationInvitationDto {
  @ApiProperty()
  @IsString()
  @MaxLength(200)
  token!: string;
}

export class UpdateApplicationMemberDto {
  @ApiProperty({
    enum: [
      ApplicationMembershipStatus.ACTIVE,
      ApplicationMembershipStatus.SUSPENDED,
    ],
  })
  @IsIn([
    ApplicationMembershipStatus.ACTIVE,
    ApplicationMembershipStatus.SUSPENDED,
  ])
  status!: ApplicationMembershipStatus;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class CreateApplicationRoleDto {
  @ApiProperty()
  @IsString()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 999, default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(999)
  priority = 0;
}

export class UpdateApplicationRoleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 999 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(999)
  priority?: number;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class ReplaceApplicationRolePermissionsDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  permissionIds!: string[];

  @ApiPropertyOptional({
    type: Object,
    example: { 'permission-uuid': ApplicationRecordScope.ASSIGNED },
  })
  @IsOptional()
  @IsObject()
  recordScopes?: Record<string, ApplicationRecordScope>;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class ReplaceApplicationMemberRolesDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  roleIds!: string[];

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}
