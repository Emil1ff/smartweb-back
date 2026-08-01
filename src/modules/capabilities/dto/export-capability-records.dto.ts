import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  ValidateNested,
} from 'class-validator';
import { QueryRecordsDto } from '@/modules/records/dto/record.dto';

export enum CapabilityExportFormat {
  CSV = 'CSV',
  JSON = 'JSON',
}

export class ExportCapabilityRecordsDto {
  @ApiProperty({
    example: 'appointments',
    description: 'Published data-model key whose records will be exported.',
  })
  @IsString()
  @Matches(/^[a-z][a-z0-9_]*$/)
  modelKey!: string;

  @ApiPropertyOptional({ enum: CapabilityExportFormat })
  @IsOptional()
  @IsEnum(CapabilityExportFormat)
  format?: CapabilityExportFormat;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Current dashboard panel used for capability binding checks.',
  })
  @IsOptional()
  @IsUUID('4')
  panelId?: string;

  @ApiPropertyOptional({ type: QueryRecordsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => QueryRecordsDto)
  query?: QueryRecordsDto;
}
