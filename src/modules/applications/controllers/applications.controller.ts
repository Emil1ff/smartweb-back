import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  ApplicationLifecycleDto,
  ApplicationVersionDto,
  CreateApplicationDto,
  ListApplicationsDto,
  UpdateApplicationDto,
} from '@/modules/applications/dto/application.dto';
import { ApplicationsService } from '@/modules/applications/services/applications.service';

@ApiTags('Dashboard applications')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang')
export class ApplicationsController {
  constructor(private readonly applications: ApplicationsService) {}

  @Get('workspaces/:workspaceId/applications')
  @ApiOperation({ summary: 'List dashboard applications in a workspace' })
  list(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Query() query: ListApplicationsDto,
  ) {
    return this.applications.list(lang, actor, workspaceId, query);
  }

  @Post('workspaces/:workspaceId/applications')
  @ApiOperation({
    summary: 'Create a dashboard application and its initial draft',
  })
  create(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: CreateApplicationDto,
  ) {
    return this.applications.create(lang, actor, workspaceId, dto);
  }

  @Get('applications/by-slug/:slug')
  @ApiOperation({ summary: 'Resolve a dashboard application by its slug' })
  getBySlug(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('slug') slug: string,
  ) {
    return this.applications.getBySlug(lang, actor, slug);
  }

  @Get('applications/:applicationId')
  get(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.applications.get(lang, actor, applicationId);
  }

  @Patch('applications/:applicationId')
  @HttpCode(200)
  update(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: UpdateApplicationDto,
  ) {
    return this.applications.update(lang, actor, applicationId, dto);
  }

  @Post('applications/:applicationId/lifecycle')
  @HttpCode(200)
  @ApiOperation({ summary: 'Apply an owner-controlled lifecycle transition' })
  lifecycle(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: ApplicationLifecycleDto,
  ) {
    return this.applications.transitionLifecycle(
      lang,
      actor,
      applicationId,
      dto,
    );
  }

  @Delete('applications/:applicationId')
  @HttpCode(200)
  remove(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: ApplicationVersionDto,
  ) {
    return this.applications.remove(lang, actor, applicationId, dto);
  }

  @Post('applications/:applicationId/restore')
  @HttpCode(200)
  @ApiOperation({ summary: 'Restore a soft-deleted dashboard application' })
  restore(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: ApplicationVersionDto,
  ) {
    return this.applications.restore(lang, actor, applicationId, dto);
  }
}
