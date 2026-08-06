import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PlatformCapabilityPolicyStatus } from '@prisma/client';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export class UpsertPlatformCapabilityPolicyDto {
  @ApiProperty({ enum: PlatformCapabilityPolicyStatus })
  @IsEnum(PlatformCapabilityPolicyStatus)
  status!: PlatformCapabilityPolicyStatus;

  @ApiPropertyOptional({
    maxLength: 500,
    description: 'Optional operator note shown in the Root console.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({
    minimum: 1,
    description: 'Optimistic concurrency token when updating an existing row.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  version?: number;
}

export class PlatformCapabilityPolicyVersionDto {
  @ApiPropertyOptional({
    minimum: 1,
    description: 'Required when a policy row already exists.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  version?: number;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
