import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PanelLayoutType } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';

export class CreatePanelDto {
  @ApiProperty({ example: 'customer' })
  @IsString()
  @Matches(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/)
  @MaxLength(80)
  key!: string;

  @ApiProperty({ example: 'Customer panel' })
  @IsString()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ example: 'customer' })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  @MaxLength(80)
  slug?: string;

  @ApiPropertyOptional({ enum: PanelLayoutType })
  @IsOptional()
  @IsEnum(PanelLayoutType)
  layoutType: PanelLayoutType = PanelLayoutType.SIDEBAR;

  @ApiPropertyOptional() @IsOptional() @IsBoolean() isDefault = false;
  @ApiPropertyOptional() @IsOptional() @IsObject() themeOverride?: Record<
    string,
    unknown
  >;
  @ApiPropertyOptional() @IsOptional() @IsObject() accessPolicy?: Record<
    string,
    unknown
  >;
}

export class UpdatePanelDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;
  @ApiPropertyOptional({ enum: PanelLayoutType })
  @IsOptional()
  @IsEnum(PanelLayoutType)
  layoutType?: PanelLayoutType;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isDefault?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsObject() themeOverride?: Record<
    string,
    unknown
  >;
  @ApiPropertyOptional() @IsOptional() @IsObject() accessPolicy?: Record<
    string,
    unknown
  >;
  @ApiProperty({ minimum: 1 }) @IsInt() @Min(1) version!: number;
}
