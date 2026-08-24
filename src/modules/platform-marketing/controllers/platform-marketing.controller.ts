import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { Permissions } from '@/common/decorators/permissions.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { Public } from '@/modules/auth/decorators/public.decorator';
import { UpdatePlatformMarketingDto } from '@/modules/platform-marketing/dto/platform-marketing.dto';
import { PlatformMarketingService } from '@/modules/platform-marketing/services/platform-marketing.service';

@ApiTags('Platform marketing')
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/platform/marketing')
export class PlatformMarketingPublicController {
  constructor(private readonly marketing: PlatformMarketingService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Get published SmartWeb marketing page content' })
  page(@Param('lang', SupportedLanguagePipe) lang: string) {
    return this.marketing.publicPage(lang);
  }
}

@ApiTags('Platform marketing admin')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/platform/marketing/admin')
export class PlatformMarketingAdminController {
  constructor(private readonly marketing: PlatformMarketingService) {}

  @Get()
  @Permissions('Marketing.View')
  @ApiOperation({
    summary: 'Get all localized marketing content for Root editor',
  })
  page(@Param('lang', SupportedLanguagePipe) lang: string) {
    return this.marketing.adminPage(lang);
  }

  @Put()
  @Permissions('Marketing.Manage')
  @ApiOperation({ summary: 'Update one locale of SmartWeb marketing content' })
  update(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdatePlatformMarketingDto,
  ) {
    return this.marketing.update(lang, actor, dto);
  }
}
