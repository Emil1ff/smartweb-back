import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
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
import { RootOnly } from '@/common/decorators/root-only.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  ListPlatformDomainsDto,
  RootDomainStatusDto,
} from '@/modules/domains/dto/application-domain.dto';
import { ApplicationDomainsService } from '@/modules/domains/services/application-domains.service';

@ApiTags('Platform domains')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@RootOnly()
@Controller(':lang/platform/domains')
export class PlatformDomainsController {
  constructor(private readonly domains: ApplicationDomainsService) {}

  @Get()
  @ApiOperation({ summary: 'List domain mappings across the platform' })
  list(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Query() query: ListPlatformDomainsDto,
  ) {
    return this.domains.platformList(lang, query);
  }

  @Post(':domainId/suspend')
  @HttpCode(200)
  @ApiOperation({ summary: 'Suspend a custom domain as platform Root' })
  suspend(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('domainId', ParseUUIDPipe) domainId: string,
    @Body() dto: RootDomainStatusDto,
  ) {
    return this.domains.rootSuspend(lang, actor, domainId, dto);
  }

  @Post(':domainId/activate')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Reactivate a verified custom domain as platform Root',
  })
  activate(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('domainId', ParseUUIDPipe) domainId: string,
    @Body() dto: RootDomainStatusDto,
  ) {
    return this.domains.rootActivate(lang, actor, domainId, dto);
  }
}
