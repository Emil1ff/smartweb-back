import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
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
import { Permissions } from '@/common/decorators/permissions.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  CreateNotificationAutomationRuleDto,
  ListNotificationAutomationRunsDto,
  UpdateNotificationAutomationRuleDto,
} from '@/modules/notification-automation/dto/notification-automation-rule.dto';
import { NotificationAutomationService } from '@/modules/notification-automation/services/notification-automation.service';

@ApiTags('Notification automation')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Permissions('Notifications.ManageAutomation')
@Controller(':lang/notifications/admin/automation')
export class NotificationAutomationController {
  constructor(private readonly automation: NotificationAutomationService) {}

  @Get('rules')
  @ApiOperation({ summary: 'List Root-managed notification automation rules' })
  list(@Param('lang', SupportedLanguagePipe) lang: string) {
    return this.automation.list(lang);
  }

  @Post('rules')
  @ApiOperation({ summary: 'Create a notification automation rule' })
  create(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateNotificationAutomationRuleDto,
  ) {
    return this.automation.create(lang, actor, dto);
  }

  @Patch('rules/:id')
  @ApiOperation({
    summary: 'Update or activate a notification automation rule',
  })
  update(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateNotificationAutomationRuleDto,
  ) {
    return this.automation.update(lang, actor, id, dto);
  }

  @Delete('rules/:id')
  @HttpCode(200)
  @ApiOperation({ summary: 'Soft-delete a notification automation rule' })
  remove(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.automation.remove(lang, actor, id);
  }

  @Post('rules/:id/run')
  @HttpCode(200)
  @ApiOperation({ summary: 'Run one active automation rule now, retry-safe' })
  run(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.automation.run(lang, id, actor.id);
  }

  @Get('rules/:id/runs')
  @ApiOperation({ summary: 'List execution history for an automation rule' })
  runs(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListNotificationAutomationRunsDto,
  ) {
    return this.automation.runs(lang, id, query);
  }
}
