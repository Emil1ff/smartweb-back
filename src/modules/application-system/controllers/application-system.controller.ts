import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  ListApplicationSystemItemsDto,
  SendApplicationNotificationDto,
  UpdateApplicationPreferencesDto,
  UpdateApplicationProfileDto,
  UpdateApplicationSystemSettingsDto,
} from '@/modules/application-system/dto/application-system.dto';
import { ApplicationMemberSystemService } from '@/modules/application-system/services/application-member-system.service';
import { ApplicationSystemSettingsService } from '@/modules/application-system/services/application-system-settings.service';
import { ApplicationSystemNotificationsService } from '@/modules/application-system/services/application-system-notifications.service';
import { ApplicationSystemAuditService } from '@/modules/application-system/services/application-system-audit.service';

@ApiTags('Application system pages')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/applications/:applicationId/system')
export class ApplicationSystemController {
  constructor(
    private readonly member: ApplicationMemberSystemService,
    private readonly settings: ApplicationSystemSettingsService,
    private readonly notifications: ApplicationSystemNotificationsService,
    private readonly audit: ApplicationSystemAuditService,
  ) {}

  @Get('profile')
  profile(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.member.profile(lang, actor, applicationId);
  }

  @Patch('profile')
  @HttpCode(200)
  updateProfile(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateApplicationProfileDto,
  ) {
    return this.member.updateProfile(lang, actor, applicationId, dto);
  }

  @Get('preferences')
  preferences(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.member.preferences(lang, actor, applicationId);
  }

  @Patch('preferences')
  @HttpCode(200)
  updatePreferences(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateApplicationPreferencesDto,
  ) {
    return this.member.updatePreferences(lang, actor, applicationId, dto);
  }

  @Get('settings')
  systemSettings(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.settings.get(lang, actor, applicationId);
  }

  @Patch('settings')
  @HttpCode(200)
  updateSystemSettings(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateApplicationSystemSettingsDto,
  ) {
    return this.settings.update(lang, actor, applicationId, dto);
  }

  @Get('notifications')
  listNotifications(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: ListApplicationSystemItemsDto,
  ) {
    return this.notifications.list(lang, actor, applicationId, query);
  }

  @Patch('notifications/:recipientId/read')
  @HttpCode(200)
  markNotificationRead(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('recipientId', ParseUUIDPipe) recipientId: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.notifications.markRead(lang, actor, applicationId, recipientId);
  }

  @Post('notifications/read-all')
  @HttpCode(200)
  markAllNotificationsRead(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.notifications.markAllRead(lang, actor, applicationId);
  }

  @Post('notifications/send')
  sendNotification(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: SendApplicationNotificationDto,
  ) {
    return this.notifications.send(lang, actor, applicationId, dto);
  }

  @Get('audit')
  auditEvents(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: ListApplicationSystemItemsDto,
  ) {
    return this.audit.list(lang, actor, applicationId, query);
  }
}
