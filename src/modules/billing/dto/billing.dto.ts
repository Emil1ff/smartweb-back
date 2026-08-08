import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  BillingInterval,
  BillingPlanStatus,
  PaymentProviderMode,
} from '@prisma/client';
import {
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
} from 'class-validator';

export class UpsertPaymentProviderDto {
  @ApiProperty({ maxLength: 120 })
  @IsString()
  @MaxLength(120)
  displayName!: string;

  @ApiPropertyOptional({ enum: PaymentProviderMode, default: 'TEST' })
  @IsOptional()
  @IsEnum(PaymentProviderMode)
  mode: PaymentProviderMode = PaymentProviderMode.TEST;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description:
      'Non-secret provider settings such as account label or instructions.',
  })
  @IsOptional()
  @IsObject()
  publicConfig?: Record<string, unknown>;

  @ApiPropertyOptional({
    writeOnly: true,
    maxLength: 4000,
    description:
      'Provider API key. It is encrypted before persistence and never returned.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  secretKey?: string;

  @ApiPropertyOptional({
    writeOnly: true,
    maxLength: 4000,
    description:
      'Webhook signing secret stored in the same encrypted credential envelope.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  webhookSecret?: string;

  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  version?: number;
}

export class ProviderVersionDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class UpsertBillingPlanDto {
  @ApiProperty({ maxLength: 120 })
  @IsString()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty({ minimum: 0, description: 'Price in minor currency units.' })
  @IsInt()
  @Min(0)
  amountMinor!: number;

  @ApiPropertyOptional({ example: 'AZN', default: 'AZN' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency = 'AZN';

  @ApiPropertyOptional({ enum: BillingInterval, default: 'MONTHLY' })
  @IsOptional()
  @IsEnum(BillingInterval)
  interval: BillingInterval = BillingInterval.MONTHLY;

  @ApiPropertyOptional({ minimum: 0, maximum: 365, default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  trialDays = 0;

  @ApiPropertyOptional({ enum: BillingPlanStatus, default: 'DRAFT' })
  @IsOptional()
  @IsEnum(BillingPlanStatus)
  status: BillingPlanStatus = BillingPlanStatus.DRAFT;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isPublic = false;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: 'Central feature and numeric limit map.',
  })
  @IsObject()
  entitlements!: Record<string, unknown>;

  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  version?: number;
}

export class StartWorkspaceSubscriptionDto {
  @ApiProperty({ example: 'PRO' })
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_]{1,39}$/)
  planCode!: string;

  @ApiPropertyOptional({ example: 'MANUAL', default: 'MANUAL' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_]{1,39}$/)
  providerKey = 'MANUAL';

  @ApiProperty({
    format: 'uuid',
    description: 'Client generated retry-safe key.',
  })
  @IsUUID('4')
  idempotencyKey!: string;
}

export class StartPlatformAccountCheckoutDto extends StartWorkspaceSubscriptionDto {}

export class CancelWorkspaceSubscriptionDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  atPeriodEnd = true;
}

export class ConfirmManualPaymentDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class ListBillingTransactionsDto {
  @ApiPropertyOptional({ default: 100, minimum: 1, maximum: 200 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(200)
  limit = 100;
}

export class SetWorkspaceCommerceDto {
  @ApiProperty({
    description:
      'When true, the workspace may operate its own application commerce (separate from SmartWeb SaaS billing).',
  })
  @IsBoolean()
  enabled!: boolean;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}
