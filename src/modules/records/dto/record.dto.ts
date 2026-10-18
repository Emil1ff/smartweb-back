import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export enum RecordFilterOperator {
  EQ = 'EQ',
  NE = 'NE',
  CONTAINS = 'CONTAINS',
  STARTS_WITH = 'STARTS_WITH',
  ENDS_WITH = 'ENDS_WITH',
  GT = 'GT',
  GTE = 'GTE',
  LT = 'LT',
  LTE = 'LTE',
  IN = 'IN',
  IS_NULL = 'IS_NULL',
}

export enum SortDirection {
  ASC = 'ASC',
  DESC = 'DESC',
}

export enum RecordAggregation {
  COUNT = 'COUNT',
  SUM = 'SUM',
  AVG = 'AVG',
  MIN = 'MIN',
  MAX = 'MAX',
}

export enum RecordPrincipalAction {
  CREATE = 'Create',
  UPDATE = 'Update',
}

export class QueryRecordPrincipalsDto {
  @ApiPropertyOptional({
    enum: RecordPrincipalAction,
    default: RecordPrincipalAction.CREATE,
  })
  @IsOptional()
  @IsEnum(RecordPrincipalAction)
  action: RecordPrincipalAction = RecordPrincipalAction.CREATE;
}

export class RecordRelationInputDto {
  @ApiProperty({ example: 'orders' })
  @IsString()
  @MaxLength(80)
  key!: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('4', { each: true })
  recordIds!: string[];
}

export class CreateRecordDto {
  @ApiProperty({ type: Object })
  @IsObject()
  data!: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  ownerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  assignedTo?: string;

  @ApiPropertyOptional({ type: [RecordRelationInputDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => RecordRelationInputDto)
  relations: RecordRelationInputDto[] = [];
}

export class UpdateRecordDto {
  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @IsObject()
  data?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  ownerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  assignedTo?: string;

  @ApiPropertyOptional({ type: [RecordRelationInputDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => RecordRelationInputDto)
  relations?: RecordRelationInputDto[];

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class DeleteRecordDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  expectedVersion!: number;
}

export class RecordFilterDto {
  @ApiProperty({ example: 'status' })
  @IsString()
  @MaxLength(80)
  field!: string;

  @ApiProperty({ enum: RecordFilterOperator })
  @IsEnum(RecordFilterOperator)
  operator!: RecordFilterOperator;

  @ApiPropertyOptional()
  @IsOptional()
  value?: unknown;
}

export class QueryRecordsDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 25 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 25;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @ApiPropertyOptional({ example: 'updated_at' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  sort?: string;

  @ApiPropertyOptional({ enum: SortDirection, default: SortDirection.DESC })
  @IsOptional()
  @IsEnum(SortDirection)
  direction: SortDirection = SortDirection.DESC;

  @ApiPropertyOptional({ type: [RecordFilterDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => RecordFilterDto)
  filters: RecordFilterDto[] = [];
}

export class AggregateRecordsDto {
  @ApiProperty({ enum: RecordAggregation })
  @IsEnum(RecordAggregation)
  aggregation!: RecordAggregation;

  @ApiPropertyOptional({ example: 'total' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  field?: string;

  @ApiPropertyOptional({ type: [RecordFilterDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => RecordFilterDto)
  filters: RecordFilterDto[] = [];
}
