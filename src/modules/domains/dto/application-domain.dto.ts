import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DomainMappingStatus, DomainMappingType } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateApplicationDomainDto {
  @ApiProperty({ example: 'portal.company.az', maxLength: 253 })
  @IsString()
  @MaxLength(253)
  hostname!: string;
}

export class VerifyApplicationDomainDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class DomainVersionDto extends VerifyApplicationDomainDto {}

export class UpdateApplicationDomainDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;

  @ApiPropertyOptional({
    description:
      'Only true is accepted. Selecting a new primary automatically clears the previous one.',
  })
  @IsOptional()
  @IsBoolean()
  isPrimary?: boolean;

  @ApiPropertyOptional({
    description: 'Redirect this secondary domain to the active primary domain.',
  })
  @IsOptional()
  @IsBoolean()
  redirectToPrimary?: boolean;
}

export class ListPlatformDomainsDto {
  @ApiPropertyOptional({ enum: DomainMappingStatus })
  @IsOptional()
  @IsEnum(DomainMappingStatus)
  status?: DomainMappingStatus;

  @ApiPropertyOptional({ enum: DomainMappingType })
  @IsOptional()
  @IsEnum(DomainMappingType)
  type?: DomainMappingType;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 200 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  limit = 50;
}

export class RootDomainSuspendDto extends DomainVersionDto {
  @ApiProperty({ example: 'SECURITY_REVIEW', maxLength: 64 })
  @IsString()
  @MaxLength(64)
  @Matches(/^[A-Z][A-Z0-9_]{2,63}$/)
  reasonCode!: string;
}

export class RootDomainReactivateDto extends DomainVersionDto {}
