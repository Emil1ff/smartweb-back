import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { CapabilityRuntimeQueryDto } from '@/modules/capabilities/dto/application-capability.dto';
import { CapabilityRuntimeService } from '@/modules/capabilities/services/capability-runtime.service';
import { ExportCapabilityRecordsDto } from '@/modules/capabilities/dto/export-capability-records.dto';
import { ReportsExportService } from '@/modules/capabilities/services/reports-export.service';
import { SearchCapabilityRecordsDto } from '@/modules/capabilities/dto/search-capability-records.dto';
import { ApplicationSearchService } from '@/modules/capabilities/services/application-search.service';

@ApiTags('Application capabilities / Runtime')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/applications/:applicationId/runtime/capabilities')
export class CapabilityRuntimeController {
  constructor(
    private readonly runtime: CapabilityRuntimeService,
    private readonly reportsExport: ReportsExportService,
    private readonly applicationSearch: ApplicationSearchService,
  ) {}

  @Get('manifest')
  @ApiOperation({
    summary: 'Get active capabilities available to the current user and panel',
    description:
      'The result is filtered by application membership, role bindings and panel bindings. Provider secrets are never exposed.',
  })
  manifest(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Query() query: CapabilityRuntimeQueryDto,
  ) {
    return this.runtime.manifest(lang, actor, applicationId, query);
  }

  @Get(':capabilityKey/bootstrap')
  @ApiOperation({
    summary: 'Bootstrap one active capability for the current runtime',
    description:
      'Returns only short-lived, user-scoped runtime data produced by the registered provider.',
  })
  bootstrap(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('capabilityKey') capabilityKey: string,
    @Query() query: CapabilityRuntimeQueryDto,
  ) {
    return this.runtime.bootstrap(
      lang,
      actor,
      applicationId,
      capabilityKey,
      query,
    );
  }

  @Post('analytics.reports-export/export')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Export permitted records through the Reports and export capability',
    description:
      'Requires an active installation visible to the current user and panel. Record-level role, ownership and model View permissions are enforced again by the record engine.',
  })
  exportRecords(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: ExportCapabilityRecordsDto,
  ) {
    return this.reportsExport.export(lang, actor, applicationId, dto);
  }

  @Post('search.application-search/search')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Search permitted records across configured application models',
    description:
      'Requires an active Application search installation. Model View permission, ownership and record scopes are enforced independently for every configured model.',
  })
  searchRecords(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: SearchCapabilityRecordsDto,
  ) {
    return this.applicationSearch.search(lang, actor, applicationId, dto);
  }
}
