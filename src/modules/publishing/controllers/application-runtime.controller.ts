import { Controller, Get, Header, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiBearerAuth, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationRuntimeService } from '@/modules/publishing/services/application-runtime.service';

@ApiTags('Application runtime')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/applications/:applicationId/runtime')
export class ApplicationRuntimeController {
  constructor(private readonly runtime: ApplicationRuntimeService) {}

  @Get('bootstrap')
  @Header('Cache-Control', 'no-store, private')
  bootstrap(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.runtime.bootstrap(lang, actor, applicationId);
  }

  @Get('panels/:panelSlug/pages/:pageSlug')
  @Header('Cache-Control', 'no-store, private')
  page(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('panelSlug') panelSlug: string,
    @Param('pageSlug') pageSlug: string,
  ) {
    return this.runtime.page(lang, actor, applicationId, panelSlug, pageSlug);
  }
}
