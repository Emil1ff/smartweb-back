import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  IsInt,
  MinLength,
} from 'class-validator';

export class SearchCapabilityRecordsDto {
  @ApiProperty({ minLength: 2, maxLength: 200 })
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  query!: string;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Optional model subset. It must be included in the installation allow-list.',
    example: ['patients', 'appointments'],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @Matches(/^[a-z][a-z0-9_]*$/, { each: true })
  modelKeys?: string[];

  @ApiPropertyOptional({ minimum: 1, maximum: 25, default: 10 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(25)
  limit = 10;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  panelId?: string;
}
