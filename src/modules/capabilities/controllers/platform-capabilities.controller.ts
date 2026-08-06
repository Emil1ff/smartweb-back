import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { RootOnly } from '@/common/decorators/root-only.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  PlatformCapabilityPolicyVersionDto,
  UpsertPlatformCapabilityPolicyDto,
} from '@/modules/capabilities/dto/platform-capability-policy.dto';
import { PlatformCapabilitiesService } from '@/modules/capabilities/services/platform-capabilities.service';

@ApiTags('Platform capabilities')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@RootOnly()
@Controller(':lang/platform/capabilities')
export class PlatformCapabilitiesController {
  constructor(private readonly capabilities: PlatformCapabilitiesService) {}

  @Get()
  @ApiOperation({
    summary: 'List catalog capabilities with Root platform policy',
    description:
      'Missing policy rows are treated as ENABLED. CORE capabilities are omitted because they are always on.',
  })
  list(@Param('lang', SupportedLanguagePipe) lang: string) {
    return this.capabilities.list(lang);
  }

  @Put(':key')
  @ApiOperation({ summary: 'Upsert platform enable/disable policy for a capability' })
  upsert(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('key') key: string,
    @Body() dto: UpsertPlatformCapabilityPolicyDto,
  ) {
    return this.capabilities.upsert(lang, actor, key, dto);
  }

  @Post(':key/enable')
  @HttpCode(200)
  enable(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('key') key: string,
    @Body() dto: PlatformCapabilityPolicyVersionDto,
  ) {
    return this.capabilities.enable(lang, actor, key, dto);
  }

  @Post(':key/disable')
  @HttpCode(200)
  disable(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('key') key: string,
    @Body() dto: PlatformCapabilityPolicyVersionDto,
  ) {
    return this.capabilities.disable(lang, actor, key, dto);
  }
}
