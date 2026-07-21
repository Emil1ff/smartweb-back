import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class UpdateSettingsDto {
  @ApiPropertyOptional({ enum: ['az', 'en', 'ru'] })
  @IsOptional()
  @IsIn(['az', 'en', 'ru'])
  language?: string;
  @ApiPropertyOptional({ enum: ['light', 'dark', 'system'] })
  @IsOptional()
  @IsIn(['light', 'dark', 'system'])
  theme?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  timezone?: string;
  @ApiPropertyOptional({ enum: ['DD.MM.YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'] })
  @IsOptional()
  @IsIn(['DD.MM.YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'])
  dateFormat?: string;
  @ApiPropertyOptional({ enum: ['12h', '24h'] })
  @IsOptional()
  @IsIn(['12h', '24h'])
  timeFormat?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(3)
  currency?: string;
}
