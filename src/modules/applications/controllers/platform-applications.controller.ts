import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { RootOnly } from '@/common/decorators/root-only.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  PlatformApplicationReactivationDto,
  PlatformApplicationSuspensionDto,
} from '@/modules/applications/dto/application.dto';
import { ApplicationsService } from '@/modules/applications/services/applications.service';

@ApiTags('Platform applications')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@RootOnly()
@Controller(':lang/platform/applications')
export class PlatformApplicationsController {
  constructor(private readonly applications: ApplicationsService) {}

  @Get()
  @ApiOperation({ summary: 'List applications across the platform' })
  list(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.applications.platformList(lang, actor);
  }

  @Post(':applicationId/suspend')
  @HttpCode(200)
  @ApiOperation({ summary: 'Suspend an application as platform Root' })
  suspend(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: PlatformApplicationSuspensionDto,
  ) {
    return this.applications.platformSuspend(lang, actor, applicationId, dto);
  }

  @Post(':applicationId/reactivate')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Release a platform-operator application suspension',
  })
  reactivate(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: PlatformApplicationReactivationDto,
  ) {
    return this.applications.platformReactivate(
      lang,
      actor,
      applicationId,
      dto,
    );
  }
}
