import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  CreateLandingDto,
  ApplyLandingTemplateDto,
  CreateLandingPageDto,
  LandingAnalyticsQueryDto,
  ListLandingSubmissionsDto,
  UpdateLandingDto,
  UpdateLandingPageDto,
  UpdateLandingSubmissionDto,
} from '@/modules/landing/dto/landing.dto';
import { LandingService } from '@/modules/landing/services/landing.service';

@ApiTags('Landing builder')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/applications/:applicationId/landing')
export class LandingController {
  constructor(private readonly landing: LandingService) {}

  @Get()
  @ApiOperation({ summary: 'Get the application landing surface' })
  get(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.landing.get(lang, actor, applicationId);
  }

  @Post()
  @ApiOperation({
    summary: 'Create the application landing surface and its home page',
  })
  create(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: CreateLandingDto,
  ) {
    return this.landing.create(lang, actor, applicationId, dto);
  }

  @Get('templates')
  @ApiOperation({ summary: 'List supported landing templates' })
  templates(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.landing.templates(lang, actor, applicationId);
  }

  @Post('templates/:templateKey/apply')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Apply a built-in template to the landing home page',
  })
  applyTemplate(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('templateKey') templateKey: string,
    @Body() dto: ApplyLandingTemplateDto,
  ) {
    return this.landing.applyTemplate(
      lang,
      actor,
      applicationId,
      templateKey,
      dto,
    );
  }

  @Patch()
  @HttpCode(200)
  @ApiOperation({ summary: 'Update landing metadata and availability' })
  update(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: UpdateLandingDto,
  ) {
    return this.landing.update(lang, actor, applicationId, dto);
  }

  @Get('submissions')
  @ApiOperation({ summary: 'List contact-form submissions' })
  submissions(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Query() query: ListLandingSubmissionsDto,
  ) {
    return this.landing.submissions(lang, actor, applicationId, query);
  }

  @Get('analytics')
  @ApiOperation({ summary: 'Get privacy-aware landing analytics' })
  analytics(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Query() query: LandingAnalyticsQueryDto,
  ) {
    return this.landing.analytics(lang, actor, applicationId, query);
  }

  @Patch('submissions/:submissionId')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Mark a landing submission as new, read or archived',
  })
  updateSubmission(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('submissionId', ParseUUIDPipe) submissionId: string,
    @Body() dto: UpdateLandingSubmissionDto,
  ) {
    return this.landing.updateSubmission(
      lang,
      actor,
      applicationId,
      submissionId,
      dto,
    );
  }

  @Get('pages')
  @ApiOperation({ summary: 'List landing pages' })
  pages(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.landing.listPages(lang, actor, applicationId);
  }

  @Post('pages')
  @ApiOperation({ summary: 'Create a landing page' })
  createPage(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: CreateLandingPageDto,
  ) {
    return this.landing.createPage(lang, actor, applicationId, dto);
  }

  @Patch('pages/:pageId')
  @HttpCode(200)
  @ApiOperation({ summary: 'Update a landing page' })
  updatePage(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('pageId', ParseUUIDPipe) pageId: string,
    @Body() dto: UpdateLandingPageDto,
  ) {
    return this.landing.updatePage(lang, actor, applicationId, pageId, dto);
  }

  @Delete('pages/:pageId')
  @HttpCode(200)
  @ApiOperation({ summary: 'Delete a non-home landing page' })
  @ApiQuery({ name: 'version', type: Number, minimum: 1 })
  removePage(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('pageId', ParseUUIDPipe) pageId: string,
    @Query('version', ParseIntPipe) version: number,
  ) {
    return this.landing.removePage(lang, actor, applicationId, pageId, version);
  }
}
