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
import {
  ChangeCapabilityStatusDto,
  InstallApplicationCapabilityDto,
  ListApplicationCapabilitiesDto,
  PreviewCapabilityEligibilityDto,
  PreviewCapabilityUninstallDto,
  ReplaceCapabilityBindingsDto,
  UninstallApplicationCapabilityDto,
  UpdateApplicationCapabilityDto,
} from '@/modules/capabilities/dto/application-capability.dto';
import { ApplicationCapabilitiesService } from '@/modules/capabilities/services/application-capabilities.service';

@ApiTags('Application capabilities / Installations')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/applications/:applicationId/capabilities')
export class ApplicationCapabilitiesController {
  constructor(private readonly capabilities: ApplicationCapabilitiesService) {}

  @Get()
  @ApiOperation({
    summary: 'List capabilities installed in this application',
  })
  list(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Query() query: ListApplicationCapabilitiesDto,
  ) {
    return this.capabilities.list(lang, actor, applicationId, query);
  }

  @Post('eligibility')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Validate a capability installation before changing state',
    description:
      'Checks provider availability, config, dashboard panels, application roles and tenant boundaries without installing anything.',
  })
  previewEligibility(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: PreviewCapabilityEligibilityDto,
  ) {
    return this.capabilities.previewEligibility(
      lang,
      actor,
      applicationId,
      dto,
    );
  }

  @Post()
  @ApiOperation({
    summary: 'Install an available provider-backed capability as a draft',
    description:
      'CORE and PLANNED catalog entries are intentionally rejected. Installation never activates a feature implicitly.',
  })
  install(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: InstallApplicationCapabilityDto,
  ) {
    return this.capabilities.install(lang, actor, applicationId, dto);
  }

  @Get(':capabilityId')
  @ApiOperation({ summary: 'Get one installed capability' })
  get(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('capabilityId', ParseUUIDPipe) capabilityId: string,
  ) {
    return this.capabilities.get(lang, actor, applicationId, capabilityId);
  }

  @Patch(':capabilityId')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Update draft/suspended capability metadata and config',
  })
  update(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('capabilityId', ParseUUIDPipe) capabilityId: string,
    @Body() dto: UpdateApplicationCapabilityDto,
  ) {
    return this.capabilities.update(
      lang,
      actor,
      applicationId,
      capabilityId,
      dto,
    );
  }

  @Put(':capabilityId/bindings')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Replace panel and application-role bindings atomically',
    description:
      'Panel and role identifiers must belong to this exact application. The complete previous binding set is replaced.',
  })
  replaceBindings(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('capabilityId', ParseUUIDPipe) capabilityId: string,
    @Body() dto: ReplaceCapabilityBindingsDto,
  ) {
    return this.capabilities.replaceBindings(
      lang,
      actor,
      applicationId,
      capabilityId,
      dto,
    );
  }

  @Get(':capabilityId/eligibility')
  @ApiOperation({
    summary: 'Re-evaluate whether an installed capability can be activated',
  })
  eligibility(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('capabilityId', ParseUUIDPipe) capabilityId: string,
  ) {
    return this.capabilities.eligibility(
      lang,
      actor,
      applicationId,
      capabilityId,
    );
  }

  @Post(':capabilityId/activate')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Activate an eligible installed capability',
  })
  activate(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('capabilityId', ParseUUIDPipe) capabilityId: string,
    @Body() dto: ChangeCapabilityStatusDto,
  ) {
    return this.capabilities.activate(
      lang,
      actor,
      applicationId,
      capabilityId,
      dto,
    );
  }

  @Post(':capabilityId/suspend')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Suspend an active capability without deleting its bindings',
  })
  suspend(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('capabilityId', ParseUUIDPipe) capabilityId: string,
    @Body() dto: ChangeCapabilityStatusDto,
  ) {
    return this.capabilities.suspend(
      lang,
      actor,
      applicationId,
      capabilityId,
      dto,
    );
  }

  @Post(':capabilityId/uninstall-preview')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Preview uninstall effects without deleting anything',
  })
  uninstallPreview(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('capabilityId', ParseUUIDPipe) capabilityId: string,
    @Body() dto: PreviewCapabilityUninstallDto,
  ) {
    return this.capabilities.uninstallPreview(
      lang,
      actor,
      applicationId,
      capabilityId,
      dto,
    );
  }

  @Delete(':capabilityId')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Uninstall a capability after an explicit preview/confirmation',
  })
  uninstall(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('capabilityId', ParseUUIDPipe) capabilityId: string,
    @Body() dto: UninstallApplicationCapabilityDto,
  ) {
    return this.capabilities.uninstall(
      lang,
      actor,
      applicationId,
      capabilityId,
      dto,
    );
  }
}
