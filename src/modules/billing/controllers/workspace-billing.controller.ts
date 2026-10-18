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
import { Public } from '@/common/decorators/public.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  CancelWorkspaceSubscriptionDto,
  StartWorkspaceSubscriptionDto,
  StartPlatformAccountCheckoutDto,
} from '@/modules/billing/dto/billing.dto';
import { PlatformBillingService } from '@/modules/billing/services/platform-billing.service';
import { WorkspaceBillingService } from '@/modules/billing/services/workspace-billing.service';
import { PlatformAccountBillingService } from '@/modules/billing/services/platform-account-billing.service';

@ApiTags('Workspace billing')
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang')
export class WorkspaceBillingController {
  constructor(
    private readonly billing: WorkspaceBillingService,
    private readonly platform: PlatformBillingService,
    private readonly account: PlatformAccountBillingService,
  ) {}

  @Public()
  @Get('billing/plans')
  listPublicPlans(@Param('lang', SupportedLanguagePipe) lang: string) {
    return this.platform.listPlans(lang, true);
  }

  @Public()
  @Get('billing/providers')
  @ApiOperation({ summary: 'List active checkout providers without secrets' })
  listCheckoutProviders(@Param('lang', SupportedLanguagePipe) lang: string) {
    return this.platform.listCheckoutProviders(lang);
  }

  @ApiBearerAuth()
  @Get('billing/me')
  @ApiOperation({ summary: 'Get the current SmartWeb account plan and limits' })
  accountOverview(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.account.overview(lang, actor);
  }

  @ApiBearerAuth()
  @Post('billing/me/checkout')
  @ApiOperation({
    summary: 'Upgrade the SmartWeb account plan using a retry-safe checkout',
  })
  accountCheckout(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: StartPlatformAccountCheckoutDto,
  ) {
    return this.account.checkout(lang, actor, dto);
  }

  @ApiBearerAuth()
  @Get('workspaces/:workspaceId/billing')
  @ApiOperation({
    deprecated: true,
    summary:
      'Inspect entitlement-neutral legacy workspace billing data for reconciliation',
  })
  overview(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
  ) {
    return this.billing.overview(lang, actor, workspaceId);
  }

  @ApiBearerAuth()
  @Post('workspaces/:workspaceId/billing/checkout')
  @ApiOperation({
    deprecated: true,
    summary:
      'Deprecated: use POST /:lang/billing/me/checkout for SmartWeb plans',
  })
  checkout(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: StartWorkspaceSubscriptionDto,
  ) {
    return this.billing.subscribe(lang, actor, workspaceId, dto);
  }

  @ApiBearerAuth()
  @Post('workspaces/:workspaceId/billing/cancel')
  @HttpCode(200)
  @ApiOperation({
    deprecated: true,
    summary:
      'Cancel entitlement-neutral legacy workspace subscription data after reconciliation',
  })
  cancel(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: CancelWorkspaceSubscriptionDto,
  ) {
    return this.billing.cancel(lang, actor, workspaceId, dto);
  }
}
