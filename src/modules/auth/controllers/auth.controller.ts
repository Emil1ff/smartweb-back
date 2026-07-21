import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Public } from '@/common/decorators/public.decorator';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import { LoginDto } from '@/modules/auth/dto/credentials/login.dto';
import { RegisterDto } from '@/modules/auth/dto/credentials/register.dto';
import { LogoutDto } from '@/modules/auth/dto/tokens/logout.dto';
import { RefreshTokenDto } from '@/modules/auth/dto/tokens/refresh-token.dto';
import { AuthProfileService } from '@/modules/auth/services/auth-profile.service';
import { AuthService } from '@/modules/auth/services/auth.service';

@ApiTags('Auth')
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly profile: AuthProfileService,
  ) {}
  @Post('register')
  @Public()
  @ApiOperation({ summary: 'Register a new user' })
  register(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Body() dto: RegisterDto,
  ) {
    return this.auth.register(lang, dto);
  }
  @Post('login')
  @Public()
  @HttpCode(HttpStatus.OK)
  login(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Body() dto: LoginDto,
  ) {
    return this.auth.login(lang, dto);
  }
  @Post('refresh')
  @Public()
  @HttpCode(HttpStatus.OK)
  refresh(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Body() dto: RefreshTokenDto,
  ) {
    return this.auth.refresh(lang, dto);
  }
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  logout(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Body() dto: LogoutDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.auth.logout(lang, dto, user.id, user.sessionId);
  }
  @Get('me') me(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.profile.me(lang, user);
  }
  @Get('audit') audit(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
  ) {
    return this.profile.audit(lang, user, limit);
  }
}
