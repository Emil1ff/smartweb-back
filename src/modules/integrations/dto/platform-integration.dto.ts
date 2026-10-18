import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PlatformIntegrationKind } from '@prisma/client';
import {
  IsEmail,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class UpsertPlatformIntegrationDto {
  @ApiProperty({ maxLength: 120 })
  @IsString()
  @MaxLength(120)
  @Matches(/\S/, { message: 'displayName must not be blank' })
  displayName!: string;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description:
      'Non-secret provider configuration. Secrets must be sent in credentials.',
  })
  @IsOptional()
  @IsObject()
  publicConfig?: Record<string, unknown>;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'string' },
    writeOnly: true,
    description:
      'Provider secrets. They are encrypted before persistence and never returned.',
  })
  @IsOptional()
  @IsObject()
  credentials?: Record<string, string>;

  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  version?: number;
}

export class PlatformIntegrationVersionDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class PlatformIntegrationTestDto extends PlatformIntegrationVersionDto {
  @ApiPropertyOptional({
    description:
      'OpenAI validation can use this model instead of the configured default.',
    maxLength: 120,
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  model?: string;

  @ApiPropertyOptional({
    description:
      'Explicit recipient required for a RESEND delivery test. Other providers ignore this field.',
    example: 'operator@example.com',
    maxLength: 254,
  })
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  recipient?: string;

  @ApiPropertyOptional({ minimum: 1000, maximum: 30000, default: 10000 })
  @IsOptional()
  @IsInt()
  @Min(1000)
  @Max(30000)
  timeoutMs = 10000;
}

export class PlatformIntegrationKindParamDto {
  @ApiProperty({ enum: PlatformIntegrationKind })
  kind!: PlatformIntegrationKind;
}
