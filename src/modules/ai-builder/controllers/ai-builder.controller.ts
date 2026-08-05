import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  ApplyAiBuilderPlanDto,
  CreateAiBuilderSessionDto,
  SendAiBuilderMessageDto,
} from '@/modules/ai-builder/dto/ai-builder.dto';
import { AiBuilderService } from '@/modules/ai-builder/services/ai-builder.service';

@ApiTags('AI Builder')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/applications/:applicationId/ai-builder')
export class AiBuilderController {
  constructor(private readonly aiBuilder: AiBuilderService) {}

  @Get('sessions')
  list(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId') applicationId: string,
  ) {
    return this.aiBuilder.list(lang, actor, applicationId);
  }

  @Post('sessions')
  create(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId') applicationId: string,
    @Body() dto: CreateAiBuilderSessionDto,
  ) {
    return this.aiBuilder.create(lang, actor, applicationId, dto);
  }

  @Get('sessions/:sessionId')
  detail(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId') applicationId: string,
    @Param('sessionId') sessionId: string,
  ) {
    return this.aiBuilder.detail(lang, actor, applicationId, sessionId);
  }

  @Post('sessions/:sessionId/messages')
  @HttpCode(200)
  message(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId') applicationId: string,
    @Param('sessionId') sessionId: string,
    @Body() dto: SendAiBuilderMessageDto,
  ) {
    return this.aiBuilder.message(lang, actor, applicationId, sessionId, dto);
  }

  @Get('sessions/:sessionId/plans/:planId')
  plan(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId') applicationId: string,
    @Param('sessionId') sessionId: string,
    @Param('planId') planId: string,
  ) {
    return this.aiBuilder.plan(lang, actor, applicationId, sessionId, planId);
  }

  @Post('sessions/:sessionId/plans/:planId/apply')
  @HttpCode(200)
  apply(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId') applicationId: string,
    @Param('sessionId') sessionId: string,
    @Param('planId') planId: string,
    @Body() dto: ApplyAiBuilderPlanDto,
  ) {
    return this.aiBuilder.apply(
      lang,
      actor,
      applicationId,
      sessionId,
      planId,
      dto,
    );
  }
}
