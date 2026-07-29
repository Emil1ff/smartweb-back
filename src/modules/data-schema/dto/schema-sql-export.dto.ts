import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsUUID,
  ValidateIf,
} from 'class-validator';

export enum SchemaSqlExportScope {
  FULL_SCHEMA = 'FULL_SCHEMA',
  RELATION = 'RELATION',
}

export enum SchemaSqlExportDialect {
  POSTGRESQL = 'POSTGRESQL',
}

export class SchemaSqlExportDto {
  @ApiProperty({ enum: SchemaSqlExportScope })
  @IsEnum(SchemaSqlExportScope)
  scope!: SchemaSqlExportScope;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Required when scope is RELATION.',
  })
  @ValidateIf(
    (dto: SchemaSqlExportDto) => dto.scope === SchemaSqlExportScope.RELATION,
  )
  @IsUUID()
  relationId?: string;

  @ApiPropertyOptional({
    enum: SchemaSqlExportDialect,
    default: SchemaSqlExportDialect.POSTGRESQL,
  })
  @IsOptional()
  @IsEnum(SchemaSqlExportDialect)
  dialect: SchemaSqlExportDialect = SchemaSqlExportDialect.POSTGRESQL;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  includeIndexes = true;
}
