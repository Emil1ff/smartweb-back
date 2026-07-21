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
import { ChangePasswordDto } from '@/modules/auth/dto/password/change-password.dto';
import { ForgotPasswordDto } from '@/modules/auth/dto/password/forgot-password.dto';
import { ResetPasswordDto } from '@/modules/auth/dto/password/reset-password.dto';
import { PasswordService } from '@/modules/auth/services/password/password.service';

@ApiTags('Auth - Password')
@Controller(':lang/auth')
export class PasswordController {
  constructor(private readonly service: PasswordService) {}
  @Post('forgot-password')
  @Public()
  @HttpCode(HttpStatus.ACCEPTED)
  forgot(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Body() dto: ForgotPasswordDto,
  ) {
    return this.service.forgot(lang, dto);
  }
  @Post('reset-password')
  @Public()
  @HttpCode(HttpStatus.OK)
  reset(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Body() dto: ResetPasswordDto,
  ) {
    return this.service.reset(lang, dto);
  }
  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  change(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Body() dto: ChangePasswordDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.change(lang, dto, user);
  }
}
