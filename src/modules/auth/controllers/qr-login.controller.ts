import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '@/common/decorators/public.decorator';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import { CreateQrLoginDto } from '@/modules/auth/dto/qr-login/create-qr-login.dto';
import { ExchangeQrLoginDto } from '@/modules/auth/dto/qr-login/exchange-qr-login.dto';
import { QrMobileActionDto } from '@/modules/auth/dto/qr-login/qr-mobile-action.dto';
import { QrLoginService } from '@/modules/auth/services/qr-login/qr-login.service';

@ApiTags('Auth - QR Login')
@Controller(':lang/auth/qr')
export class QrLoginController {
  constructor(private readonly service: QrLoginService) {}
  @Post('sessions') @Public() @HttpCode(HttpStatus.CREATED) create(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Body() dto: CreateQrLoginDto,
  ) {
    return this.service.create(lang, dto);
  }
  @Get('sessions/:id/status') @Public() status(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('x-qr-browser-secret') secret?: string,
  ) {
    return this.service.status(lang, id, secret);
  }
  @Post('scan') @HttpCode(HttpStatus.OK) scan(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Body() dto: QrMobileActionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.scan(lang, dto.challengeToken, user);
  }
  @Post('approve') @HttpCode(HttpStatus.OK) approve(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Body() dto: QrMobileActionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.approve(lang, dto.challengeToken, user);
  }
  @Post('deny') @HttpCode(HttpStatus.OK) deny(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Body() dto: QrMobileActionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.deny(lang, dto.challengeToken, user);
  }
  @Post('exchange') @Public() @HttpCode(HttpStatus.OK) exchange(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Body() dto: ExchangeQrLoginDto,
  ) {
    return this.service.exchange(lang, dto);
  }
}
