import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ApplicationVisibility,
  BuilderPageStatus,
  LandingStructureMode,
  LandingSubmissionStatus,
} from '@prisma/client';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsHexColor,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PATH_PATTERN = /^\/(?:[a-z0-9]+(?:-[a-z0-9]+)*\/?)*$/;

export class LandingSeoDto {
  @ApiPropertyOptional({ maxLength: 60 })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  title?: string;

  @ApiPropertyOptional({ maxLength: 160 })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  description?: string;

  @ApiPropertyOptional({ type: [String], maxItems: 20 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  keywords?: string[];

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  noIndex?: boolean;

  @ApiPropertyOptional({ example: '/about' })
  @IsOptional()
  @IsString()
  @Matches(PATH_PATTERN)
  @MaxLength(200)
  canonicalPath?: string;

  @ApiPropertyOptional({ maxLength: 70 })
  @IsOptional()
  @IsString()
  @MaxLength(70)
  ogTitle?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  ogDescription?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('4')
  ogImageAssetId?: string;
}

export class LandingThemeDto {
  @ApiPropertyOptional({ example: '#f97316' })
  @IsOptional()
  @IsHexColor()
  primaryColor?: string;

  @ApiPropertyOptional({ example: '#06b6d4' })
  @IsOptional()
  @IsHexColor()
  accentColor?: string;

  @ApiPropertyOptional({ example: '#f8fafc' })
  @IsOptional()
  @IsHexColor()
  backgroundColor?: string;

  @ApiPropertyOptional({ example: '#ffffff' })
  @IsOptional()
  @IsHexColor()
  surfaceColor?: string;

  @ApiPropertyOptional({ enum: ['MODERN', 'CLASSIC', 'ROUNDED'] })
  @IsOptional()
  @IsIn(['MODERN', 'CLASSIC', 'ROUNDED'])
  fontFamily?: 'MODERN' | 'CLASSIC' | 'ROUNDED';
}

export class LandingSettingsDto {
  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  showPoweredBy?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  cookieBanner?: boolean;

  @ApiPropertyOptional({ enum: ['STATIC', 'FIXED'], default: 'STATIC' })
  @IsOptional()
  @IsIn(['STATIC', 'FIXED'])
  navigationBehavior?: 'STATIC' | 'FIXED';

  @ApiPropertyOptional({ type: () => LandingThemeDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => LandingThemeDto)
  theme?: LandingThemeDto;
}

export class CreateLandingDto {
  @ApiProperty({ example: 'SmartLife' })
  @IsString()
  @Matches(/\S/)
  @MaxLength(120)
  title!: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({
    enum: ['blank', 'saas', 'texnoland'],
    default: 'blank',
  })
  @IsOptional()
  @IsString()
  @IsIn(['blank', 'saas', 'texnoland'])
  @Matches(SLUG_PATTERN)
  @MaxLength(80)
  templateKey = 'blank';

  @ApiPropertyOptional({
    enum: ApplicationVisibility,
    default: ApplicationVisibility.PUBLIC,
  })
  @IsOptional()
  @IsEnum(ApplicationVisibility)
  visibility: ApplicationVisibility = ApplicationVisibility.PUBLIC;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  enabled = false;

  @ApiPropertyOptional({
    enum: LandingStructureMode,
    default: LandingStructureMode.SINGLE_PAGE,
    description:
      'SINGLE_PAGE scrolls navigation to sections; MULTI_PAGE routes to separate landing pages.',
  })
  @IsOptional()
  @IsEnum(LandingStructureMode)
  structureMode: LandingStructureMode = LandingStructureMode.SINGLE_PAGE;

  @ApiPropertyOptional({ type: LandingSeoDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => LandingSeoDto)
  seo?: LandingSeoDto;

  @ApiPropertyOptional({ type: LandingSettingsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => LandingSettingsDto)
  settings?: LandingSettingsDto;
}

export class UpdateLandingDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/\S/)
  @MaxLength(120)
  title?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsIn(['blank', 'saas', 'texnoland'])
  @Matches(SLUG_PATTERN)
  @MaxLength(80)
  templateKey?: string;

  @ApiPropertyOptional({ enum: ApplicationVisibility })
  @IsOptional()
  @IsEnum(ApplicationVisibility)
  visibility?: ApplicationVisibility;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ enum: LandingStructureMode })
  @IsOptional()
  @IsEnum(LandingStructureMode)
  structureMode?: LandingStructureMode;

  @ApiPropertyOptional({ type: LandingSeoDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => LandingSeoDto)
  seo?: LandingSeoDto;

  @ApiPropertyOptional({ type: LandingSettingsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => LandingSettingsDto)
  settings?: LandingSettingsDto;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class ApplyLandingTemplateDto {
  @ApiProperty({ minimum: 1, description: 'Current landing version.' })
  @IsInt()
  @Min(1)
  version!: number;

  @ApiPropertyOptional({ enum: ['REPLACE', 'APPEND'], default: 'REPLACE' })
  @IsOptional()
  @IsIn(['REPLACE', 'APPEND'])
  mode: 'REPLACE' | 'APPEND' = 'REPLACE';
}

export class LandingPagePresentationDto {
  @ApiPropertyOptional({ maxLength: 60 })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  title?: string;

  @ApiPropertyOptional({ maxLength: 160 })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  description?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  noIndex?: boolean;
}

export class CreateLandingPageDto {
  @ApiProperty({ example: 'About us' })
  @IsString()
  @Matches(/\S/)
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ example: 'about' })
  @IsOptional()
  @IsString()
  @Matches(SLUG_PATTERN)
  @MaxLength(80)
  slug?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  icon?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isHome = false;

  @ApiPropertyOptional({ type: LandingPagePresentationDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => LandingPagePresentationDto)
  presentation?: LandingPagePresentationDto;
}

export class UpdateLandingPageDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/\S/)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(SLUG_PATTERN)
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
  @IsBoolean()
  isHome?: boolean;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  order?: number;

  @ApiPropertyOptional({ type: LandingPagePresentationDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => LandingPagePresentationDto)
  presentation?: LandingPagePresentationDto;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}

export class ListLandingSubmissionsDto {
  @ApiPropertyOptional({ enum: LandingSubmissionStatus })
  @IsOptional()
  @IsEnum(LandingSubmissionStatus)
  status?: LandingSubmissionStatus;

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ minimum: 1, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}

export class LandingAnalyticsQueryDto {
  @ApiPropertyOptional({ example: '2026-07-01' })
  @IsOptional()
  @IsDateString({ strict: true })
  from?: string;

  @ApiPropertyOptional({ example: '2026-07-31' })
  @IsOptional()
  @IsDateString({ strict: true })
  to?: string;
}

export class UpdateLandingSubmissionDto {
  @ApiProperty({ enum: LandingSubmissionStatus })
  @IsEnum(LandingSubmissionStatus)
  status!: LandingSubmissionStatus;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  version!: number;
}
