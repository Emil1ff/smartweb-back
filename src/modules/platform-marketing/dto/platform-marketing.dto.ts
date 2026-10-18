import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  Min,
} from 'class-validator';

export class UpdatePlatformMarketingDto {
  @ApiProperty({ enum: ['az', 'en', 'ru'] })
  @IsIn(['az', 'en', 'ru'])
  locale!: 'az' | 'en' | 'ru';

  @ApiProperty({ type: Object })
  @IsObject()
  content!: Record<string, unknown>;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  expectedRevision!: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  isPublished?: boolean;
}
