import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { Permissions } from '@/common/decorators/permissions.decorator';
import { RootOnly } from '@/common/decorators/root-only.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  PlatformIntegrationTestDto,
  PlatformIntegrationVersionDto,
  UpsertPlatformIntegrationDto,
} from '@/modules/integrations/dto/platform-integration.dto';
import { PlatformIntegrationsService } from '@/modules/integrations/services/platform-integrations.service';

@ApiTags('Platform integrations')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@RootOnly()
@Controller(':lang/platform/integrations')
export class PlatformIntegrationsController {
  constructor(private readonly integrations: PlatformIntegrationsService) {}

  @Get()
  @Permissions('Integrations.View')
  list(@Param('lang', SupportedLanguagePipe) lang: string) {
    return this.integrations.list(lang);
  }

  @Put(':kind')
  @Permissions('Integrations.Manage')
  upsert(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('kind') kind: string,
    @Body() dto: UpsertPlatformIntegrationDto,
  ) {
    return this.integrations.upsert(lang, actor, kind, dto);
  }

  @Post(':kind/activate')
  @HttpCode(200)
  @Permissions('Integrations.Manage')
  activate(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('kind') kind: string,
    @Body() dto: PlatformIntegrationVersionDto,
  ) {
    return this.integrations.activate(lang, actor, kind, dto.version);
  }

  @Post(':kind/disable')
  @HttpCode(200)
  @Permissions('Integrations.Manage')
  disable(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('kind') kind: string,
    @Body() dto: PlatformIntegrationVersionDto,
  ) {
    return this.integrations.disable(lang, actor, kind, dto.version);
  }

  @Post(':kind/test')
  @HttpCode(200)
  @Permissions('Integrations.Manage')
  test(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('kind') kind: string,
    @Body() dto: PlatformIntegrationTestDto,
  ) {
    return this.integrations.test(lang, actor, kind, dto);
  }
}
