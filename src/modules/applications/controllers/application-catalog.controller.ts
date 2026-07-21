import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { RootOnly } from '@/common/decorators/root-only.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  CreateApplicationTemplateDto,
  CreateApplicationThemeDto,
  ListApplicationCatalogDto,
  UpdateApplicationTemplateDto,
  UpdateApplicationThemeDto,
} from '@/modules/applications/dto/application-catalog.dto';
import { ApplicationCatalogService } from '@/modules/applications/services/application-catalog.service';

@ApiTags('Application template and theme catalog')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/application-catalog')
export class ApplicationCatalogController {
  constructor(private readonly catalog: ApplicationCatalogService) {}

  @Get()
  list(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: ListApplicationCatalogDto,
  ) {
    return this.catalog.list(lang, actor, query);
  }

  @Post('templates')
  @RootOnly()
  createTemplate(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateApplicationTemplateDto,
  ) {
    return this.catalog.createTemplate(lang, actor, dto);
  }

  @Patch('templates/:key')
  @RootOnly()
  @HttpCode(200)
  updateTemplate(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('key') key: string,
    @Body() dto: UpdateApplicationTemplateDto,
  ) {
    return this.catalog.updateTemplate(lang, actor, key, dto);
  }

  @Post('themes')
  @RootOnly()
  createTheme(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateApplicationThemeDto,
  ) {
    return this.catalog.createTheme(lang, actor, dto);
  }

  @Patch('themes/:key')
  @RootOnly()
  @HttpCode(200)
  updateTheme(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('key') key: string,
    @Body() dto: UpdateApplicationThemeDto,
  ) {
    return this.catalog.updateTheme(lang, actor, key, dto);
  }
}
