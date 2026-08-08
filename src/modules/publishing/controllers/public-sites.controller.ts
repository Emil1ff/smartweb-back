import { Controller, Get, Header, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import { OptionalAuth } from '@/modules/auth/decorators/optional-auth.decorator';
import { PublicSitesService } from '@/modules/publishing/services/public-sites.service';

@ApiTags('Public sites')
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@OptionalAuth()
@Controller(':lang/sites')
export class PublicSitesController {
  constructor(private readonly sites: PublicSitesService) {}

  @Get('by-application/:applicationId')
  @Header('Cache-Control', 'public, max-age=60')
  @ApiOperation({
    summary: 'Resolve the canonical public site URL by application id',
  })
  resolveApplication(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('applicationId', new ParseUUIDPipe()) applicationId: string,
  ) {
    return this.sites.resolveApplication(lang, applicationId);
  }

  @Get(':siteSlug')
  @Header('Cache-Control', 'public, max-age=60')
  @ApiOperation({
    summary: 'Resolve a globally unique public site slug',
    description:
      'Resolves the professional /sites/{slug} URL to its published application runtime.',
  })
  resolve(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('siteSlug') siteSlug: string,
  ) {
    return this.sites.resolve(lang, siteSlug);
  }
}
