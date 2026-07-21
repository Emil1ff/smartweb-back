import { Body, Controller, Get, HttpCode, Param, Patch } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import { UpdateNotificationPreferencesDto } from '@/modules/users/dto/update-notification-preferences.dto';
import { UpdateProfileDto } from '@/modules/users/dto/update-profile.dto';
import { UpdateSettingsDto } from '@/modules/users/dto/update-settings.dto';
import { UserSettingsService } from '@/modules/users/services/user-settings.service';

@ApiTags('Users / My account')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/users/me')
export class MyProfileController {
  constructor(private readonly service: UserSettingsService) {}

  @Get('profile')
  @ApiOperation({ summary: 'Get my profile' })
  profile(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.service.profile(lang, actor);
  }

  @Patch('profile')
  @HttpCode(200)
  @ApiOperation({ summary: 'Update my profile' })
  updateProfile(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateProfileDto,
  ) {
    return this.service.updateProfile(lang, actor, dto);
  }

  @Get('settings')
  @ApiOperation({ summary: 'Get my settings' })
  settings(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.service.settings(lang, actor);
  }

  @Patch('settings')
  @HttpCode(200)
  @ApiOperation({ summary: 'Update my settings' })
  updateSettings(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateSettingsDto,
  ) {
    return this.service.updateSettings(lang, actor, dto);
  }

  @Get('notification-preferences')
  @ApiOperation({ summary: 'Get my notification preferences' })
  preferences(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.service.preferences(lang, actor);
  }

  @Patch('notification-preferences')
  @HttpCode(200)
  @ApiOperation({ summary: 'Update my notification preferences' })
  updatePreferences(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateNotificationPreferencesDto,
  ) {
    return this.service.updatePreferences(lang, actor, dto);
  }
}
