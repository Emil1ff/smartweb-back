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
  CreateCareTeamAssignmentDto,
  EndCareTeamAssignmentDto,
  UpsertPatientProfileDto,
  UpsertPractitionerProfileDto,
} from '@/modules/smart-care/dto/smart-care.dto';
import { SmartCareService } from '@/modules/smart-care/services/smart-care.service';

@ApiTags('SmartCare')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/applications/:applicationId/smartcare')
export class SmartCareController {
  constructor(private readonly smartCare: SmartCareService) {}

  @Get('me')
  @ApiOperation({
    summary: 'Get the current member care identity and care team',
  })
  me(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.smartCare.me(lang, actor, applicationId);
  }

  @Get('directory')
  @ApiOperation({
    summary: 'List SmartCare profiles and assignments (owner only)',
  })
  directory(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.smartCare.directory(lang, actor, applicationId);
  }

  @Put('patients/:membershipId')
  @HttpCode(200)
  @ApiOperation({ summary: 'Create or update a patient identity (owner only)' })
  patient(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('membershipId', ParseUUIDPipe) membershipId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpsertPatientProfileDto,
  ) {
    return this.smartCare.upsertPatient(
      lang,
      actor,
      applicationId,
      membershipId,
      dto,
    );
  }

  @Put('practitioners/:membershipId')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Create or update a practitioner identity (owner only)',
  })
  practitioner(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('membershipId', ParseUUIDPipe) membershipId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpsertPractitionerProfileDto,
  ) {
    return this.smartCare.upsertPractitioner(
      lang,
      actor,
      applicationId,
      membershipId,
      dto,
    );
  }

  @Post('care-team')
  @ApiOperation({ summary: 'Assign a practitioner to a patient (owner only)' })
  assign(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateCareTeamAssignmentDto,
  ) {
    return this.smartCare.assign(lang, actor, applicationId, dto);
  }

  @Patch('care-team/:assignmentId/end')
  @HttpCode(200)
  @ApiOperation({ summary: 'End a care-team assignment (owner only)' })
  endAssignment(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('assignmentId', ParseUUIDPipe) assignmentId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: EndCareTeamAssignmentDto,
  ) {
    return this.smartCare.endAssignment(
      lang,
      actor,
      applicationId,
      assignmentId,
      dto,
    );
  }
}
