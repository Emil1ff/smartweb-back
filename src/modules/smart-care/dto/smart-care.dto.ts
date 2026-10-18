import { CareTeamAssignmentRole, SmartCareProfileStatus } from '@prisma/client';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, type TransformFnParams } from 'class-transformer';
import {
  IsEnum,
  IsISO8601,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const CLINICAL_IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._/-]{1,63}$/;
const trim = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class UpsertPatientProfileDto {
  @ApiProperty({
    minimum: 0,
    description: 'Use 0 to create the profile, otherwise its current version.',
  })
  @IsInt()
  @Min(0)
  version!: number;

  @ApiPropertyOptional({
    minLength: 2,
    maxLength: 64,
    pattern: CLINICAL_IDENTIFIER.source,
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(64)
  @Matches(CLINICAL_IDENTIFIER)
  medicalRecordNumber?: string;

  @ApiPropertyOptional({ enum: SmartCareProfileStatus })
  @IsOptional()
  @IsEnum(SmartCareProfileStatus)
  status?: SmartCareProfileStatus;
}

export class UpsertPractitionerProfileDto {
  @ApiProperty({
    minimum: 0,
    description: 'Use 0 to create the profile, otherwise its current version.',
  })
  @IsInt()
  @Min(0)
  version!: number;

  @ApiPropertyOptional({
    minLength: 2,
    maxLength: 64,
    pattern: CLINICAL_IDENTIFIER.source,
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(64)
  @Matches(CLINICAL_IDENTIFIER)
  practitionerNumber?: string;

  @ApiPropertyOptional({
    minLength: 2,
    maxLength: 64,
    pattern: CLINICAL_IDENTIFIER.source,
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(64)
  @Matches(CLINICAL_IDENTIFIER)
  licenseNumber?: string;

  @ApiPropertyOptional({ minLength: 2, maxLength: 120 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  specialty?: string;

  @ApiPropertyOptional({ enum: SmartCareProfileStatus })
  @IsOptional()
  @IsEnum(SmartCareProfileStatus)
  status?: SmartCareProfileStatus;
}

export class CreateCareTeamAssignmentDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  patientProfileId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  practitionerProfileId!: string;

  @ApiPropertyOptional({ enum: CareTeamAssignmentRole })
  @IsOptional()
  @IsEnum(CareTeamAssignmentRole)
  role?: CareTeamAssignmentRole;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Defaults to the database current time.',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  startsAt?: string;
}

export class EndCareTeamAssignmentDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;

  @ApiPropertyOptional({
    format: 'date-time',
    description:
      'Defaults to now. A future assignment is cancelled at its start instant.',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  endedAt?: string;

  @ApiPropertyOptional({ minLength: 2, maxLength: 500 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(500)
  reason?: string;
}
