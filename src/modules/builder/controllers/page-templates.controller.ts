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
import { ApplyPageTemplateDto } from '@/modules/builder/dto/page-template.dto';
import { PageTemplatesService } from '@/modules/builder/services/page-templates.service';

@ApiTags('Dashboard builder / Page templates')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/applications/:applicationId')
export class PageTemplatesController {
  constructor(private readonly templates: PageTemplatesService) {}

  @Get('page-templates')
  list(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.templates.list(lang, actor, applicationId);
  }

  @Post('pages/from-template')
  apply(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: ApplyPageTemplateDto,
  ) {
    return this.templates.apply(lang, actor, applicationId, dto);
  }
}
