import { Transform } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import {
  CAPABILITY_AVAILABILITIES,
  CAPABILITY_CATEGORIES,
  type CapabilityAvailability,
  type CapabilityCategory,
} from '@/modules/capabilities/interfaces/capability-provider.interface';

export class ListCapabilityCatalogDto {
  @ApiPropertyOptional({
    enum: CAPABILITY_CATEGORIES,
    example: 'COMMUNICATION',
  })
  @IsOptional()
  @IsIn(CAPABILITY_CATEGORIES)
  category?: CapabilityCategory;

  @ApiPropertyOptional({
    enum: CAPABILITY_AVAILABILITIES,
    example: 'PLANNED',
  })
  @IsOptional()
  @IsIn(CAPABILITY_AVAILABILITIES)
  availability?: CapabilityAvailability;

  @ApiPropertyOptional({
    description:
      'Filter by actual installability. A capability is installable only when an AVAILABLE/BETA provider is registered.',
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === true || value === 'true') return true;
    if (value === false || value === 'false') return false;
    return value as unknown;
  })
  @IsBoolean()
  installable?: boolean;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}
