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
  CreateApplicationDto,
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
  ) {
    return this.applications.list(lang, actor, workspaceId);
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

  @Get('applications/:applicationId/domains')
  domains(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.applications.domains(lang, actor, applicationId);
  }

  @Delete('applications/:applicationId')
  @HttpCode(200)
  remove(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.applications.remove(lang, actor, applicationId);
  }
}
