import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  DataFieldType,
  DataModelStatus,
  DataOwnershipMode,
  DataRelationType,
  RelationDeleteBehavior,
} from '@prisma/client';
import {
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
  IsIn,
  Max,
  ValidateNested,
} from 'class-validator';

const KEY_PATTERN = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

export class CreateFieldInputDto {
  @ApiProperty({ example: 'customer_name' })
  @IsString()
  @Matches(KEY_PATTERN)
  @MaxLength(80)
  key!: string;

  @ApiProperty({ example: 'Customer name' })
  @IsString()
  @MaxLength(120)
  label!: string;

  @ApiProperty({ enum: DataFieldType })
  @IsEnum(DataFieldType)
  type!: DataFieldType;

  @ApiPropertyOptional() @IsOptional() @IsBoolean() required = false;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() unique = false;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() indexed = false;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() searchable = false;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() sortable = false;
  @ApiPropertyOptional({
    description: 'Value applied when a new record omits this field.',
  })
  @IsOptional()
  defaultValue?: unknown;
  @ApiPropertyOptional() @IsOptional() @IsObject() validation?: Record<
    string,
    unknown
  >;
  @ApiPropertyOptional() @IsOptional() @IsObject() presentation?: Record<
    string,
    unknown
  >;
}

export class CreateModelDto {
  @ApiProperty({ example: 'customer' })
  @IsString()
  @Matches(KEY_PATTERN)
  @MaxLength(80)
  key!: string;

  @ApiProperty({ example: 'Customer' })
  @IsString()
  @MaxLength(120)
  name!: string;

  @ApiProperty({ example: 'Customers' })
  @IsString()
  @MaxLength(120)
  pluralName!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) icon?: string;

  @ApiPropertyOptional({ enum: DataOwnershipMode })
  @IsOptional()
  @IsEnum(DataOwnershipMode)
  ownershipMode: DataOwnershipMode = DataOwnershipMode.SHARED;

  @ApiPropertyOptional({ type: [CreateFieldInputDto] })
  @IsOptional()
  @IsArray()
  @ArrayUnique((field: CreateFieldInputDto) => field.key)
  @ValidateNested({ each: true })
  @Type(() => CreateFieldInputDto)
  fields: CreateFieldInputDto[] = [];
}

export class UpdateModelDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  pluralName?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) icon?: string;
  @ApiPropertyOptional({ enum: DataModelStatus })
  @IsOptional()
  @IsEnum(DataModelStatus)
  status?: DataModelStatus;
  @ApiPropertyOptional({ enum: DataOwnershipMode })
  @IsOptional()
  @IsEnum(DataOwnershipMode)
  ownershipMode?: DataOwnershipMode;
  @ApiProperty({ minimum: 1 }) @IsInt() @Min(1) version!: number;
}

export class CreateFieldDto extends CreateFieldInputDto {}

export class UpdateFieldDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  label?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() required?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() unique?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() indexed?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() searchable?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() sortable?: boolean;
  @ApiPropertyOptional({
    description: 'Value applied when a new record omits this field.',
  })
  @IsOptional()
  defaultValue?: unknown;
  @ApiPropertyOptional() @IsOptional() @IsObject() validation?: Record<
    string,
    unknown
  >;
  @ApiPropertyOptional() @IsOptional() @IsObject() presentation?: Record<
    string,
    unknown
  >;
  @ApiProperty({ minimum: 1 }) @IsInt() @Min(1) version!: number;
}

export class ProposeFieldChangeDto {
  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  expectedPublishedVersion!: number;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  expectedDraftRevision!: number;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  expectedModelVersion!: number;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  expectedFieldVersion!: number;

  @ApiPropertyOptional() @IsOptional() @IsBoolean() required?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() unique?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() indexed?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() searchable?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() sortable?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsObject() validation?: Record<
    string,
    unknown
  >;
  @ApiPropertyOptional({
    description:
      'Whether backfillDefault is intentionally supplied, including null.',
  })
  @IsOptional()
  @IsBoolean()
  backfillDefaultProvided = false;

  @ApiPropertyOptional({
    description:
      'Explicit value used only to fill missing values during this plan.',
  })
  @IsOptional()
  backfillDefault?: unknown;
}

export class ExpectedSchemaChangePlanVersionDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  expectedVersion!: number;
}

export class BackfillSchemaChangePlanDto extends ExpectedSchemaChangePlanVersionDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 500, default: 100 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  batchSize = 100;
}

export class QuerySchemaChangePlansDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  modelId?: string;
}

export class CreateRelationDto {
  @ApiProperty() @IsUUID() sourceModelId!: string;
  @ApiProperty() @IsUUID() targetModelId!: string;
  @ApiProperty() @IsString() @MaxLength(120) name!: string;
  @ApiProperty({ example: 'orders' })
  @IsString()
  @Matches(KEY_PATTERN)
  @MaxLength(80)
  sourceKey!: string;
  @ApiProperty({ example: 'customer' })
  @IsString()
  @Matches(KEY_PATTERN)
  @MaxLength(80)
  targetKey!: string;
  @ApiProperty({ enum: DataRelationType })
  @IsEnum(DataRelationType)
  type!: DataRelationType;
  @ApiPropertyOptional({ enum: RelationDeleteBehavior })
  @IsOptional()
  @IsEnum(RelationDeleteBehavior)
  onDelete: RelationDeleteBehavior = RelationDeleteBehavior.RESTRICT;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() required = false;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() confirmCascade = false;
}

export class UpdateRelationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;
  @ApiPropertyOptional({ enum: RelationDeleteBehavior })
  @IsOptional()
  @IsEnum(RelationDeleteBehavior)
  onDelete?: RelationDeleteBehavior;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() required?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() confirmCascade = false;
  @ApiProperty({ minimum: 1 }) @IsInt() @Min(1) version!: number;
}

export class ConfirmSchemaDeletionDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;

  @ApiProperty({
    description: 'Token returned by the deletion-impact endpoint.',
  })
  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  impactToken!: string;

  @ApiProperty({ enum: ['DELETE_MODEL', 'DELETE_FIELD', 'DELETE_RELATION'] })
  @IsString()
  @IsIn(['DELETE_MODEL', 'DELETE_FIELD', 'DELETE_RELATION'])
  confirmation!: 'DELETE_MODEL' | 'DELETE_FIELD' | 'DELETE_RELATION';
}
