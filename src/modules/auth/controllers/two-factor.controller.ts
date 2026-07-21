import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '@/common/decorators/public.decorator';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import { TwoFactorCodeDto } from '@/modules/auth/dto/two-factor/two-factor-code.dto';
import { TwoFactorDisableDto } from '@/modules/auth/dto/two-factor/two-factor-disable.dto';
import { TwoFactorLoginDto } from '@/modules/auth/dto/two-factor/two-factor-login.dto';
import { TwoFactorService } from '@/modules/auth/services/two-factor/two-factor.service';

@ApiTags('Auth - Two Factor')
@Controller(':lang/auth/2fa')
export class TwoFactorController {
  constructor(private readonly service: TwoFactorService) {}
  @Post('setup') @HttpCode(HttpStatus.OK) setup(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.setup(lang, user);
  }
  @Post('enable') @HttpCode(HttpStatus.OK) enable(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Body() dto: TwoFactorCodeDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.enable(lang, dto, user);
  }
  @Post('disable') @HttpCode(HttpStatus.OK) disable(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Body() dto: TwoFactorDisableDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.disable(lang, dto, user);
  }
  @Post('login-verify') @Public() @HttpCode(HttpStatus.OK) verify(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Body() dto: TwoFactorLoginDto,
  ) {
    return this.service.verifyLogin(lang, dto);
  }
  @Post('recovery-codes/regenerate') @HttpCode(HttpStatus.OK) regenerate(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Body() dto: TwoFactorDisableDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.regenerateRecoveryCodes(lang, dto, user);
  }
}
