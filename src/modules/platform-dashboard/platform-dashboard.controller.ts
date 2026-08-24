import { Controller, Get, Param } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { RootOnly } from '@/common/decorators/root-only.decorator';
import { Permissions } from '@/common/decorators/permissions.decorator';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { PlatformDashboardService } from '@/modules/platform-dashboard/platform-dashboard.service';

@ApiTags('Platform dashboard')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/platform/dashboard')
export class PlatformDashboardController {
  constructor(private readonly dashboard: PlatformDashboardService) {}

  @Get()
  @RootOnly()
  @ApiOperation({
    summary: 'Get the root platform operational overview',
    description:
      'Returns live platform totals, seven-day growth, delivery health and recent activity. Root access only.',
  })
  get(@Param('lang', SupportedLanguagePipe) lang: string) {
    return this.dashboard.get(lang);
  }

  @Get('sites')
  @Permissions('Sites.View')
  @ApiOperation({
    summary: 'List all published SmartWeb sites',
    description:
      'Returns platform-wide direct site links and studio access metadata. Root access only.',
  })
  sites(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.dashboard.sites(lang, actor);
  }
}
