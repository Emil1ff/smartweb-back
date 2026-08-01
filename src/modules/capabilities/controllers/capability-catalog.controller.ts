import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import { ListCapabilityCatalogDto } from '@/modules/capabilities/dto/capability-catalog.dto';
import { CapabilityRegistryService } from '@/modules/capabilities/services/capability-registry.service';

@ApiTags('Application capabilities / Catalog')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/capabilities/catalog')
export class CapabilityCatalogController {
  constructor(private readonly registry: CapabilityRegistryService) {}

  @Get()
  @ApiOperation({
    summary: 'List the honest capability catalog',
    description:
      'CORE features are already part of every application. PLANNED features cannot be installed. Only AVAILABLE/BETA entries backed by a registered provider are installable.',
  })
  list(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Query() query: ListCapabilityCatalogDto,
  ) {
    return this.registry.catalog(lang, query);
  }

  @Get(':key')
  @ApiOperation({
    summary: 'Get one capability definition and its availability',
  })
  get(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('key') key: string,
  ) {
    return this.registry.get(lang, key);
  }
}
