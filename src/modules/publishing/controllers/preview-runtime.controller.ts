import { Controller, Get, Header, Param } from '@nestjs/common';
import { ApiParam, ApiTags } from '@nestjs/swagger';
import { Public } from '@/common/decorators/public.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import { PreviewRuntimeService } from '@/modules/publishing/services/preview-runtime.service';

@ApiTags('Dashboard builder / Public preview runtime')
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Public()
@Controller(':lang/preview/:token')
export class PreviewRuntimeController {
  constructor(private readonly runtime: PreviewRuntimeService) {}

  @Get('bootstrap')
  @Header('Cache-Control', 'no-store, private')
  @Header('X-Robots-Tag', 'noindex, nofollow, noarchive')
  bootstrap(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('token') token: string,
  ) {
    return this.runtime.bootstrap(lang, token);
  }

  @Get('panels/:panelSlug/pages/:pageSlug')
  @Header('Cache-Control', 'no-store, private')
  @Header('X-Robots-Tag', 'noindex, nofollow, noarchive')
  page(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('token') token: string,
    @Param('panelSlug') panelSlug: string,
    @Param('pageSlug') pageSlug: string,
  ) {
    return this.runtime.page(lang, token, panelSlug, pageSlug);
  }

  @Get('landing/bootstrap')
  @Header('Cache-Control', 'no-store, private')
  @Header('X-Robots-Tag', 'noindex, nofollow, noarchive')
  landingBootstrap(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('token') token: string,
  ) {
    return this.runtime.landingBootstrap(lang, token);
  }

  @Get('landing/pages/:pageSlug')
  @Header('Cache-Control', 'no-store, private')
  @Header('X-Robots-Tag', 'noindex, nofollow, noarchive')
  landingPage(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('token') token: string,
    @Param('pageSlug') pageSlug: string,
  ) {
    return this.runtime.landingPage(lang, token, pageSlug);
  }
}
