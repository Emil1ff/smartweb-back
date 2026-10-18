import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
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
import {
  AppointmentRuntimeQueryDto,
  BookAppointmentDto,
  CreateAppointmentAvailabilityDto,
  ListAppointmentSlotsDto,
  ListAppointmentsDto,
  RescheduleAppointmentDto,
  TransitionAppointmentDto,
  UpdateAppointmentAvailabilityDto,
} from '@/modules/capabilities/dto/appointment-capability.dto';
import { AppointmentsService } from '@/modules/capabilities/services/appointments.service';

@ApiTags('Application capabilities / Runtime')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/applications/:applicationId/runtime/capabilities')
export class CapabilityRuntimeController {
  constructor(
    private readonly runtime: CapabilityRuntimeService,
    private readonly reportsExport: ReportsExportService,
    private readonly applicationSearch: ApplicationSearchService,
    private readonly appointments: AppointmentsService,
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

  @Get('scheduling.appointments/providers')
  @ApiOperation({ summary: 'List appointment providers and availability' })
  appointmentProviders(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Query() query: AppointmentRuntimeQueryDto,
  ) {
    return this.appointments.providers(
      lang,
      actor,
      applicationId,
      query.panelId,
    );
  }

  @Get('scheduling.appointments/slots')
  @ApiOperation({
    summary: 'List bookable appointment slots for a provider day',
  })
  appointmentSlots(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Query() query: ListAppointmentSlotsDto,
  ) {
    return this.appointments.slots(lang, actor, applicationId, query);
  }

  @Post('scheduling.appointments/availability')
  @ApiOperation({ summary: 'Create provider appointment availability' })
  createAppointmentAvailability(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Query() query: AppointmentRuntimeQueryDto,
    @Body() dto: CreateAppointmentAvailabilityDto,
  ) {
    return this.appointments.createAvailability(
      lang,
      actor,
      applicationId,
      dto,
      query.panelId,
    );
  }

  @Patch('scheduling.appointments/availability/:availabilityId')
  @ApiOperation({ summary: 'Update provider appointment availability' })
  updateAppointmentAvailability(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('availabilityId', ParseUUIDPipe) availabilityId: string,
    @Query() query: AppointmentRuntimeQueryDto,
    @Body() dto: UpdateAppointmentAvailabilityDto,
  ) {
    return this.appointments.updateAvailability(
      lang,
      actor,
      applicationId,
      availabilityId,
      dto,
      query.panelId,
    );
  }

  @Post('scheduling.appointments/appointments')
  @ApiOperation({
    summary: 'Request an appointment and reserve an available slot',
    description:
      'Creates a PENDING appointment. The provider and customer slot is reserved atomically until the request is cancelled, rescheduled or completed.',
  })
  bookAppointment(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Query() query: AppointmentRuntimeQueryDto,
    @Body() dto: BookAppointmentDto,
  ) {
    return this.appointments.book(
      lang,
      actor,
      applicationId,
      dto,
      query.panelId,
    );
  }

  @Patch('scheduling.appointments/appointments/:appointmentId/reschedule')
  @ApiParam({ name: 'appointmentId', format: 'uuid' })
  @ApiOperation({
    summary: 'Reschedule an appointment into a generated available slot',
    description:
      'Only PENDING or CONFIRMED appointments can be rescheduled. A successful reschedule returns the appointment to PENDING for provider confirmation.',
  })
  rescheduleAppointment(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('appointmentId', ParseUUIDPipe) appointmentId: string,
    @Query() query: AppointmentRuntimeQueryDto,
    @Body() dto: RescheduleAppointmentDto,
  ) {
    return this.appointments.reschedule(
      lang,
      actor,
      applicationId,
      appointmentId,
      dto,
      query.panelId,
    );
  }

  @Get('scheduling.appointments/appointments')
  @ApiOperation({ summary: 'List visible appointments' })
  listAppointments(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Query() dto: ListAppointmentsDto,
  ) {
    return this.appointments.list(lang, actor, applicationId, dto, dto.panelId);
  }

  @Patch('scheduling.appointments/appointments/:appointmentId/status')
  @ApiOperation({
    summary: 'Confirm, check in, cancel, complete or mark no-show',
  })
  transitionAppointment(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('appointmentId', ParseUUIDPipe) appointmentId: string,
    @Query() query: AppointmentRuntimeQueryDto,
    @Body() dto: TransitionAppointmentDto,
  ) {
    return this.appointments.transition(
      lang,
      actor,
      applicationId,
      appointmentId,
      dto,
      query.panelId,
    );
  }
}
