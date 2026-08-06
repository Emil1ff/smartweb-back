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
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { Permissions } from '@/common/decorators/permissions.decorator';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import { ListNotificationsDto } from '@/modules/notifications/dto/list-notifications.dto';
import { SendNotificationDto } from '@/modules/notifications/dto/send-notification.dto';
import { NotificationsService } from '@/modules/notifications/services/notifications.service';

@ApiTags('Notifications')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'List my notifications' })
  list(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: ListNotificationsDto,
  ) {
    return this.notifications.list(lang, actor, query);
  }

  @Patch(':id/read')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark one notification as read' })
  markRead(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.notifications.markRead(lang, actor, id);
  }

  @Post('read-all')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark all my notifications as read' })
  markAllRead(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.notifications.markAllRead(lang, actor);
  }

  @Get('admin/templates')
  @Permissions('Notifications.Send')
  @ApiOperation({ summary: 'List reusable Root notification templates' })
  templates(@Param('lang', SupportedLanguagePipe) lang: string) {
    return this.notifications.templates(lang);
  }

  @Get('admin/sent')
  @Permissions('Notifications.ViewSent')
  @ApiOperation({ summary: 'List platform notifications sent by admins' })
  sent(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Query() query: ListNotificationsDto,
  ) {
    return this.notifications.sent(lang, query);
  }

  @Post('admin/send')
  @Permissions('Notifications.Send')
  @ApiOperation({
    summary: 'Send a live notification to selected or all active users',
  })
  send(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: SendNotificationDto,
  ) {
    return this.notifications.send(lang, actor, dto);
  }
}
