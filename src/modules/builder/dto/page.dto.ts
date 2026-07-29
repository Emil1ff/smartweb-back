import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BuilderPageStatus, BuilderPageType } from '@prisma/client';
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CreatePageDto {
  @ApiProperty()
  @IsUUID()
  panelId!: string;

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

  @ApiPropertyOptional({ example: 'orders' })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/)
  @MaxLength(80)
  key?: string;

  @ApiPropertyOptional({ enum: BuilderPageType })
  @IsOptional()
  @IsEnum(BuilderPageType)
  type: BuilderPageType = BuilderPageType.CUSTOM;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  icon?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  layout?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  dataBindings?: Record<string, unknown>;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isHome = false;
}

export class UpdatePageDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  @MaxLength(80)
  slug?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  icon?: string;

  @ApiPropertyOptional({ enum: BuilderPageStatus })
  @IsOptional()
  @IsEnum(BuilderPageStatus)
  status?: BuilderPageStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  layout?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  dataBindings?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  accessPolicy?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  presentation?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isHome?: boolean;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class PageOrderItemDto {
  @ApiProperty()
  @IsUUID()
  id!: string;

  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  order!: number;

  @ApiPropertyOptional({
    minimum: 1,
    description:
      'Current page version. Send it for every page to enable optimistic concurrency protection.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  version?: number;
}

export class ReorderPagesDto {
  @ApiProperty({ type: [PageOrderItemDto] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique((item: PageOrderItemDto) => item.id)
  @ArrayUnique((item: PageOrderItemDto) => item.order)
  @ValidateNested({ each: true })
  @Type(() => PageOrderItemDto)
  pages!: PageOrderItemDto[];
}
