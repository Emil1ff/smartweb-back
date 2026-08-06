import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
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
  ConfirmManualPaymentDto,
  ListBillingTransactionsDto,
  ProviderVersionDto,
  SetWorkspaceCommerceDto,
  UpsertBillingPlanDto,
  UpsertPaymentProviderDto,
} from '@/modules/billing/dto/billing.dto';
import { BillingDunningService } from '@/modules/billing/services/billing-dunning.service';
import { PlatformBillingService } from '@/modules/billing/services/platform-billing.service';

@ApiTags('Platform billing')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@RootOnly()
@Controller(':lang/platform/billing')
export class PlatformBillingController {
  constructor(
    private readonly billing: PlatformBillingService,
    private readonly dunning: BillingDunningService,
  ) {}

  @Get('providers')
  listProviders(@Param('lang', SupportedLanguagePipe) lang: string) {
    return this.billing.listProviders(lang);
  }

  @Put('providers/:key')
  upsertProvider(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('key') key: string,
    @Body() dto: UpsertPaymentProviderDto,
  ) {
    return this.billing.upsertProvider(lang, actor, key, dto);
  }

  @Post('providers/:key/activate')
  @HttpCode(200)
  activateProvider(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('key') key: string,
    @Body() dto: ProviderVersionDto,
  ) {
    return this.billing.activateProvider(lang, actor, key, dto);
  }

  @Post('providers/:key/disable')
  @HttpCode(200)
  disableProvider(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('key') key: string,
    @Body() dto: ProviderVersionDto,
  ) {
    return this.billing.disableProvider(lang, actor, key, dto);
  }

  @Get('plans')
  listPlans(@Param('lang', SupportedLanguagePipe) lang: string) {
    return this.billing.listPlans(lang);
  }

  @Put('plans/:code')
  upsertPlan(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('code') code: string,
    @Body() dto: UpsertBillingPlanDto,
  ) {
    return this.billing.upsertPlan(lang, actor, code, dto);
  }

  @Get('commerce-workspaces')
  listCommerceWorkspaces(@Param('lang', SupportedLanguagePipe) lang: string) {
    return this.billing.listCommerceWorkspaces(lang);
  }

  @Put('workspaces/:workspaceId/commerce')
  setWorkspaceCommerce(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: SetWorkspaceCommerceDto,
  ) {
    return this.billing.setWorkspaceCommerce(lang, actor, workspaceId, dto);
  }

  @Get('transactions')
  listTransactions(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Query() query: ListBillingTransactionsDto,
  ) {
    return this.billing.listTransactions(lang, query);
  }

  @Post('transactions/:transactionId/confirm-manual')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Confirm a MANUAL payment and activate its workspace subscription',
  })
  confirmManual(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('transactionId', ParseUUIDPipe) transactionId: string,
    @Body() dto: ConfirmManualPaymentDto,
  ) {
    return this.billing.confirmManual(lang, actor, transactionId, dto);
  }

  @Post('dunning/run')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Mark overdue ACTIVE/TRIALING subscriptions as PAST_DUE and notify workspace owners',
  })
  runDunning(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.dunning.run(lang, actor);
  }
}
