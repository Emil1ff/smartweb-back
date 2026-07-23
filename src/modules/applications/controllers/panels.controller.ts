import {
  Body,
  Controller,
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
  CreatePanelDto,
  ReplacePanelAudienceRolesDto,
  UpdatePanelDto,
} from '@/modules/applications/dto/panel.dto';
import { PanelsService } from '@/modules/applications/services/panels.service';

@ApiTags('Dashboard applications / Panels')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/applications/:applicationId/panels')
export class PanelsController {
  constructor(private readonly panels: PanelsService) {}

  @Get()
  list(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.panels.list(lang, actor, applicationId);
  }

  @Post()
  create(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: CreatePanelDto,
  ) {
    return this.panels.create(lang, actor, applicationId, dto);
  }

  @Patch(':panelId')
  @HttpCode(200)
  update(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('panelId', ParseUUIDPipe) panelId: string,
    @Body() dto: UpdatePanelDto,
  ) {
    return this.panels.update(lang, actor, applicationId, panelId, dto);
  }

  @Put(':panelId/audience-roles')
  @HttpCode(200)
  replaceAudienceRoles(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('panelId', ParseUUIDPipe) panelId: string,
    @Body() dto: ReplacePanelAudienceRolesDto,
  ) {
    return this.panels.replaceAudienceRoles(
      lang,
      actor,
      applicationId,
      panelId,
      dto,
    );
  }
}
