import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { PublishApplicationDto } from '@/modules/publishing/dto/publish.dto';
import { PublishingService } from '@/modules/publishing/services/publishing.service';

@ApiTags('Dashboard builder / Publishing')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/applications/:applicationId')
export class PublishingController {
  constructor(private readonly publishing: PublishingService) {}

  @Get('draft')
  draft(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.publishing.draft(lang, actor, applicationId);
  }

  @Post('publish/validate')
  validate(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.publishing.validate(lang, actor, applicationId);
  }

  @Post('publish')
  publish(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: PublishApplicationDto,
  ) {
    return this.publishing.publish(lang, actor, applicationId, dto);
  }

  @Get('versions')
  versions(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.publishing.versions(lang, actor, applicationId);
  }
}
