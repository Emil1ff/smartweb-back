import { Controller, Get, Header, Headers, Param } from '@nestjs/common';
import { ApiBearerAuth, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import { OptionalAuth } from '@/modules/auth/decorators/optional-auth.decorator';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { HostedRuntimeService } from '@/modules/publishing/services/hosted-runtime.service';

@ApiTags('Hosted application runtime')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@OptionalAuth()
@Controller(':lang/runtime')
export class HostedRuntimeController {
  constructor(private readonly runtime: HostedRuntimeService) {}

  @Get('context')
  @Header('Cache-Control', 'no-store')
  context(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Headers('host') host: string | undefined,
  ) {
    return this.runtime.context(lang, host);
  }

  @Get('bootstrap')
  @Header('Cache-Control', 'no-store')
  bootstrap(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser | undefined,
    @Headers('host') host: string | undefined,
  ) {
    return this.runtime.bootstrap(lang, actor, host);
  }

  @Get('panels/:panelSlug/pages/:pageSlug')
  @Header('Cache-Control', 'no-store')
  page(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser | undefined,
    @Headers('host') host: string | undefined,
    @Param('panelSlug') panelSlug: string,
    @Param('pageSlug') pageSlug: string,
  ) {
    return this.runtime.page(lang, actor, host, panelSlug, pageSlug);
  }

  @Get('landing/bootstrap')
  @Header('Cache-Control', 'no-store')
  landingBootstrap(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser | undefined,
    @Headers('host') host: string | undefined,
  ) {
    return this.runtime.landingBootstrap(lang, actor, host);
  }

  @Get('landing/pages/:pageSlug')
  @Header('Cache-Control', 'no-store')
  landingPage(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser | undefined,
    @Headers('host') host: string | undefined,
    @Param('pageSlug') pageSlug: string,
  ) {
    return this.runtime.landingPage(lang, actor, host, pageSlug);
  }
}
