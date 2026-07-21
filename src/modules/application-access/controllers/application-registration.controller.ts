import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { Public } from '@/common/decorators/public.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import { RegisterDto } from '@/modules/auth/dto/credentials/register.dto';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { ApplicationRegistrationService } from '@/modules/application-access/services/application-registration.service';
import { UpdateApplicationRegistrationDto } from '@/modules/application-access/dto/application-access.dto';

@ApiTags('Application public registration')
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/applications/:applicationId/registration')
export class ApplicationRegistrationController {
  constructor(private readonly registration: ApplicationRegistrationService) {}

  @Get()
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  info(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.registration.info(lang, applicationId);
  }

  @Post()
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  register(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: RegisterDto,
  ) {
    return this.registration.register(lang, applicationId, dto);
  }

  @Post('join')
  @ApiBearerAuth()
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  join(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.registration.join(lang, actor, applicationId);
  }

  @Patch()
  @ApiBearerAuth()
  @HttpCode(200)
  update(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateApplicationRegistrationDto,
  ) {
    return this.registration.update(lang, actor, applicationId, dto);
  }
}
