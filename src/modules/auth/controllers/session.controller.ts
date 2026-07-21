import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import { SessionService } from '@/modules/auth/services/sessions/session.service';

@ApiTags('Auth Sessions')
@Controller(':lang/auth')
export class SessionController {
  constructor(private readonly sessionService: SessionService) {}

  @Get('sessions')
  @ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
  @ApiOperation({ summary: 'List active sessions' })
  list(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.sessionService.list(lang, user);
  }

  @Delete('sessions/:id')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
  @ApiOperation({ summary: 'Revoke one owned session' })
  revoke(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.sessionService.revoke(lang, id, user);
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
  @ApiOperation({ summary: 'Logout from all devices' })
  logoutAll(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.sessionService.logoutAll(lang, user);
  }
}
