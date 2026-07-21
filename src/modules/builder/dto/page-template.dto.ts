import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

export class ApplyPageTemplateDto {
  @ApiProperty({ example: 'crud-management' })
  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  @MaxLength(80)
  templateKey!: string;

  @ApiProperty()
  @IsUUID()
  panelId!: string;

  @ApiPropertyOptional({ description: 'Required by data-aware templates.' })
  @IsOptional()
  @IsUUID()
  modelId?: string;

  @ApiProperty({ example: 'Orders' })
  @IsString()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ example: 'orders' })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  @MaxLength(80)
  slug?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isHome = false;
}
