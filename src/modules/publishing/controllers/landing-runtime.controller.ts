import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import { OptionalAuth } from '@/modules/auth/decorators/optional-auth.decorator';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { LandingRuntimeService } from '@/modules/publishing/services/landing-runtime.service';
import { CreateLandingSubmissionDto } from '@/modules/publishing/dto/landing-submission.dto';
import { TrackLandingEventDto } from '@/modules/publishing/dto/landing-analytics.dto';

@ApiTags('Landing runtime')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@OptionalAuth()
@Controller(':lang/applications/:applicationId/runtime/landing')
export class LandingRuntimeController {
  constructor(private readonly runtime: LandingRuntimeService) {}

  @Get('bootstrap')
  @Header('Cache-Control', 'no-store')
  bootstrap(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser | undefined,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.runtime.bootstrap(lang, actor, applicationId);
  }

  @Get('pages/:pageSlug')
  @Header('Cache-Control', 'no-store')
  page(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser | undefined,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('pageSlug') pageSlug: string,
  ) {
    return this.runtime.page(lang, actor, applicationId, pageSlug);
  }

  @Post('pages/:pageSlug/submissions')
  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  @ApiOperation({ summary: 'Submit a published landing contact form' })
  submit(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser | undefined,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('pageSlug') pageSlug: string,
    @Body() dto: CreateLandingSubmissionDto,
  ) {
    return this.runtime.submit(lang, actor, applicationId, pageSlug, dto);
  }

  @Post('pages/:pageSlug/events')
  @HttpCode(202)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Record a validated published landing event' })
  track(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser | undefined,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('pageSlug') pageSlug: string,
    @Body() dto: TrackLandingEventDto,
  ) {
    return this.runtime.track(lang, actor, applicationId, pageSlug, dto);
  }
}
