import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BuilderComponentType } from '@prisma/client';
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
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const KEY_PATTERN = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

export class GridPlacementDto {
  @ApiProperty({ minimum: 0, maximum: 11 })
  @IsInt()
  @Min(0)
  @Max(11)
  x!: number;

  @ApiProperty({ minimum: 0, maximum: 999 })
  @IsInt()
  @Min(0)
  @Max(999)
  y!: number;

  @ApiProperty({ minimum: 1, maximum: 12 })
  @IsInt()
  @Min(1)
  @Max(12)
  width!: number;

  @ApiProperty({ minimum: 1, maximum: 100 })
  @IsInt()
  @Min(1)
  @Max(100)
  height!: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  hidden = false;
}

export class ComponentGridDto {
  @ApiProperty({ type: GridPlacementDto })
  @ValidateNested()
  @Type(() => GridPlacementDto)
  desktop!: GridPlacementDto;

  @ApiPropertyOptional({ type: GridPlacementDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => GridPlacementDto)
  tablet?: GridPlacementDto;

  @ApiPropertyOptional({ type: GridPlacementDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => GridPlacementDto)
  mobile?: GridPlacementDto;
}

export class CreateComponentDto {
  @ApiPropertyOptional({ example: 'orders_table' })
  @IsOptional()
  @IsString()
  @Matches(KEY_PATTERN)
  @MaxLength(80)
  key?: string;

  @ApiProperty({ enum: BuilderComponentType })
  @IsEnum(BuilderComponentType)
  type!: BuilderComponentType;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  componentVersion = 1;

  @ApiProperty({ type: ComponentGridDto })
  @ValidateNested()
  @Type(() => ComponentGridDto)
  grid!: ComponentGridDto;

  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @IsObject()
  config: Record<string, unknown> = {};

  @ApiProperty({ type: Object })
  @IsObject()
  binding!: Record<string, unknown>;

  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @IsObject()
  accessPolicy?: Record<string, unknown>;
}

export class UpdateComponentDto {
  @ApiPropertyOptional({ type: ComponentGridDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ComponentGridDto)
  grid?: ComponentGridDto;

  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @IsObject()
  binding?: Record<string, unknown>;

  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @IsObject()
  accessPolicy?: Record<string, unknown>;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class ComponentLayoutItemDto {
  @ApiProperty()
  @IsUUID()
  id!: string;

  @ApiProperty({ type: ComponentGridDto })
  @ValidateNested()
  @Type(() => ComponentGridDto)
  grid!: ComponentGridDto;

  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  order!: number;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class UpdateComponentLayoutDto {
  @ApiProperty({ type: [ComponentLayoutItemDto] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique((item: ComponentLayoutItemDto) => item.id)
  @ArrayUnique((item: ComponentLayoutItemDto) => item.order)
  @ValidateNested({ each: true })
  @Type(() => ComponentLayoutItemDto)
  components!: ComponentLayoutItemDto[];
}
