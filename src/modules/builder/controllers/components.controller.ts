import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  CreateComponentDto,
  UpdateComponentDto,
  UpdateComponentLayoutDto,
} from '@/modules/builder/dto/component.dto';
import { ComponentsService } from '@/modules/builder/services/components.service';

@ApiTags('Dashboard builder / Components')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/applications/:applicationId')
export class ComponentsController {
  constructor(private readonly components: ComponentsService) {}

  @Get('component-registry')
  registry(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.components.registryList(lang, actor, applicationId);
  }

  @Get('pages/:pageId/components')
  list(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('pageId', ParseUUIDPipe) pageId: string,
  ) {
    return this.components.list(lang, actor, applicationId, pageId);
  }

  @Post('pages/:pageId/components')
  create(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('pageId', ParseUUIDPipe) pageId: string,
    @Body() dto: CreateComponentDto,
  ) {
    return this.components.create(lang, actor, applicationId, pageId, dto);
  }

  @Get('pages/:pageId/components/:componentId')
  get(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('pageId', ParseUUIDPipe) pageId: string,
    @Param('componentId', ParseUUIDPipe) componentId: string,
  ) {
    return this.components.get(lang, actor, applicationId, pageId, componentId);
  }

  @Patch('pages/:pageId/components/:componentId')
  @HttpCode(200)
  update(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('pageId', ParseUUIDPipe) pageId: string,
    @Param('componentId', ParseUUIDPipe) componentId: string,
    @Body() dto: UpdateComponentDto,
  ) {
    return this.components.update(
      lang,
      actor,
      applicationId,
      pageId,
      componentId,
      dto,
    );
  }

  @Delete('pages/:pageId/components/:componentId')
  @HttpCode(200)
  @ApiQuery({ name: 'version', type: Number, minimum: 1 })
  remove(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('pageId', ParseUUIDPipe) pageId: string,
    @Param('componentId', ParseUUIDPipe) componentId: string,
    @Query('version', ParseIntPipe) version: number,
  ) {
    return this.components.remove(
      lang,
      actor,
      applicationId,
      pageId,
      componentId,
      version,
    );
  }

  @Put('pages/:pageId/components/layout')
  @HttpCode(200)
  layout(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('pageId', ParseUUIDPipe) pageId: string,
    @Body() dto: UpdateComponentLayoutDto,
  ) {
    return this.components.layout(lang, actor, applicationId, pageId, dto);
  }
}
