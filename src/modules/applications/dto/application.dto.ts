import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ApplicationAccessMode,
  ApplicationPanelMode,
  ApplicationRegistrationMode,
  ApplicationStatus,
  ApplicationVisibility,
  PanelLayoutType,
} from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';

export class ListApplicationsDto {
  @ApiPropertyOptional({
    default: false,
    description: 'When true, return only soft-deleted applications.',
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  deletedOnly = false;
}

export class CreateApplicationDto {
  @ApiProperty({ example: 'Sales dashboard' })
  @IsString()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ example: 'sales-dashboard' })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  @MaxLength(80)
  slug?: string;

  @ApiPropertyOptional({ enum: ['az', 'en', 'ru'], default: 'az' })
  @IsOptional()
  @IsIn(['az', 'en', 'ru'])
  defaultLanguage = 'az';

  @ApiPropertyOptional({ default: 'blank' })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  @MaxLength(80)
  templateKey = 'blank';

  @ApiPropertyOptional({ default: 'smart-light' })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  @MaxLength(80)
  themeKey = 'smart-light';

  @ApiPropertyOptional({ enum: ApplicationVisibility })
  @IsOptional()
  @IsEnum(ApplicationVisibility)
  visibility: ApplicationVisibility = ApplicationVisibility.PRIVATE;

  @ApiPropertyOptional({
    enum: ApplicationAccessMode,
    description:
      'MULTIPLE workspaces always use RBAC. SINGLE workspaces default to SIMPLE.',
  })
  @IsOptional()
  @IsEnum(ApplicationAccessMode)
  accessMode?: ApplicationAccessMode;

  @ApiPropertyOptional({
    enum: ApplicationPanelMode,
    deprecated: true,
    description:
      'Deprecated compatibility field. Panel mode is inherited from the workspace.',
  })
  @IsOptional()
  @IsEnum(ApplicationPanelMode)
  panelMode?: ApplicationPanelMode;

  @ApiPropertyOptional({ enum: ApplicationRegistrationMode })
  @IsOptional()
  @IsEnum(ApplicationRegistrationMode)
  registrationMode: ApplicationRegistrationMode =
    ApplicationRegistrationMode.CLOSED;

  @ApiPropertyOptional({ enum: PanelLayoutType })
  @IsOptional()
  @IsEnum(PanelLayoutType)
  layoutType: PanelLayoutType = PanelLayoutType.SIDEBAR;

  @ApiPropertyOptional({ default: 'Main panel' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  panelName = 'Main panel';

  @ApiPropertyOptional({
    description: 'Strict theme token overrides merged over the selected theme.',
  })
  @IsOptional()
  @IsObject()
  theme?: Record<string, unknown>;
}

export class UpdateApplicationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ enum: ApplicationVisibility })
  @IsOptional()
  @IsEnum(ApplicationVisibility)
  visibility?: ApplicationVisibility;

  @ApiPropertyOptional({
    enum: ['az', 'en', 'ru'],
    description: 'Default UI language for the application runtime.',
  })
  @IsOptional()
  @IsIn(['az', 'en', 'ru'])
  defaultLanguage?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  theme?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  @MaxLength(80)
  themeKey?: string;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class ApplicationVersionDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class ApplicationLifecycleDto extends ApplicationVersionDto {
  @ApiProperty({
    enum: [
      ApplicationStatus.DRAFT_ONLY,
      ApplicationStatus.ACTIVE,
      ApplicationStatus.MAINTENANCE,
      ApplicationStatus.ARCHIVED,
    ],
    description:
      'Owner-controlled lifecycle target. SUSPENDED is platform-controlled and is never accepted here.',
  })
  @IsIn([
    ApplicationStatus.DRAFT_ONLY,
    ApplicationStatus.ACTIVE,
    ApplicationStatus.MAINTENANCE,
    ApplicationStatus.ARCHIVED,
  ])
  status!: ApplicationStatus;
}

export class PlatformApplicationSuspensionDto extends ApplicationVersionDto {
  @ApiProperty({
    example: 'SECURITY_REVIEW',
    minLength: 3,
    maxLength: 64,
  })
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_]{2,63}$/)
  reasonCode!: string;
}

export class PlatformApplicationReactivationDto extends ApplicationVersionDto {}

/**
 * Intentionally omitted from UpdateApplicationDto (forbidNonWhitelisted):
 * - accessMode → POST /applications/:id/access-mode (preview + confirmation)
 * - registrationMode / registrationRoleId → PATCH /applications/:id/registration
 * - slug / platform subdomain → immutable after create; custom domains use Domains API
 * - panelMode → inherited from workspace topology
 */
