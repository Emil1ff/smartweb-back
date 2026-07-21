import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  CreatePageDto,
  ReorderPagesDto,
  UpdatePageDto,
} from '@/modules/builder/dto/page.dto';
import { PagesService } from '@/modules/builder/services/pages.service';

@ApiTags('Dashboard builder / Pages')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/applications/:applicationId')
export class PagesController {
  constructor(private readonly pages: PagesService) {}

  @Get('pages')
  list(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.pages.list(lang, actor, applicationId);
  }

  @Post('pages')
  create(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: CreatePageDto,
  ) {
    return this.pages.create(lang, actor, applicationId, dto);
  }

  @Get('pages/:pageId')
  get(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('pageId', ParseUUIDPipe) pageId: string,
  ) {
    return this.pages.get(lang, actor, applicationId, pageId);
  }

  @Patch('pages/:pageId')
  @HttpCode(200)
  update(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('pageId', ParseUUIDPipe) pageId: string,
    @Body() dto: UpdatePageDto,
  ) {
    return this.pages.update(lang, actor, applicationId, pageId, dto);
  }

  @Delete('pages/:pageId')
  @HttpCode(200)
  remove(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('pageId', ParseUUIDPipe) pageId: string,
  ) {
    return this.pages.remove(lang, actor, applicationId, pageId);
  }

  @Put('panels/:panelId/pages/order')
  reorder(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('panelId', ParseUUIDPipe) panelId: string,
    @Body() dto: ReorderPagesDto,
  ) {
    return this.pages.reorder(lang, actor, applicationId, panelId, dto);
  }
}
