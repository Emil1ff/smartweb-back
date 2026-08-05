import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Redirect,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '@/common/decorators/public.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import { OAuthCallbackDto } from '@/modules/auth/dto/oauth/oauth-callback.dto';
import { OAuthExchangeDto } from '@/modules/auth/dto/oauth/oauth-exchange.dto';
import { GoogleOAuthService } from '@/modules/auth/services/oauth/google-oauth.service';

@ApiTags('Auth - OAuth')
@Controller(':lang/auth/google')
export class OAuthController {
  constructor(private readonly service: GoogleOAuthService) {}
  @Get('status') @Public() async status() {
    return {
      success: true,
      data: { enabled: await this.service.isAvailable() },
    };
  }

  @Get() @Public() @Redirect() async redirect(
    @Param('lang', SupportedLanguagePipe) lang: string,
  ) {
    return {
      url: await this.service.authorizationUrl(lang),
      statusCode: HttpStatus.FOUND,
    };
  }
  @Get('callback') @Public() @Redirect() callback(
    @Query() query: OAuthCallbackDto,
  ) {
    return this.service.callback(query);
  }

  @Post('exchange') @Public() @HttpCode(HttpStatus.OK) exchange(
    @Body() dto: OAuthExchangeDto,
  ) {
    return this.service.exchange(dto.ticket);
  }
}
