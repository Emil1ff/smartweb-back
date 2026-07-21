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
} from '@nestjs/common';
import { ApiBearerAuth, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  AcceptApplicationInvitationDto,
  ChangeApplicationAccessModeDto,
  CreateApplicationInvitationDto,
  PreviewApplicationAccessModeDto,
  UpdateApplicationMemberDto,
} from '@/modules/application-access/dto/application-access.dto';
import { ApplicationAccessService } from '@/modules/application-access/services/application-access.service';
import { ApplicationRuntimePolicyService } from '@/modules/application-access/policies/application-runtime-policy.service';
import { ApplicationAccessModeService } from '@/modules/application-access/services/application-access-mode.service';

@ApiTags('Application users and access')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang')
export class ApplicationAccessController {
  constructor(
    private readonly access: ApplicationAccessService,
    private readonly runtime: ApplicationRuntimePolicyService,
    private readonly accessMode: ApplicationAccessModeService,
  ) {}

  @Post('applications/:applicationId/access-mode/preview')
  @HttpCode(200)
  previewAccessMode(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: PreviewApplicationAccessModeDto,
  ) {
    return this.accessMode.preview(lang, actor, applicationId, dto);
  }

  @Post('applications/:applicationId/access-mode')
  @HttpCode(200)
  changeAccessMode(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: ChangeApplicationAccessModeDto,
  ) {
    return this.accessMode.change(lang, actor, applicationId, dto);
  }

  @Get('applications/:applicationId/access/me')
  async myAccess(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    const scope = await this.runtime.resolve(actor, applicationId);
    return this.access.myAccess(lang, scope);
  }

  @Get('applications/:applicationId/members')
  members(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.access.members(lang, actor, applicationId);
  }

  @Patch('applications/:applicationId/members/:membershipId')
  @HttpCode(200)
  updateMember(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('membershipId', ParseUUIDPipe) membershipId: string,
    @Body() dto: UpdateApplicationMemberDto,
  ) {
    return this.access.updateMember(
      lang,
      actor,
      applicationId,
      membershipId,
      dto,
    );
  }

  @Delete('applications/:applicationId/members/:membershipId')
  @HttpCode(200)
  removeMember(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('membershipId', ParseUUIDPipe) membershipId: string,
  ) {
    return this.access.removeMember(lang, actor, applicationId, membershipId);
  }

  @Get('applications/:applicationId/invitations')
  invitations(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.access.invitations(lang, actor, applicationId);
  }

  @Post('applications/:applicationId/invitations')
  invite(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: CreateApplicationInvitationDto,
  ) {
    return this.access.invite(lang, actor, applicationId, dto);
  }

  @Delete('applications/:applicationId/invitations/:invitationId')
  @HttpCode(200)
  revokeInvitation(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('invitationId', ParseUUIDPipe) invitationId: string,
  ) {
    return this.access.revokeInvitation(
      lang,
      actor,
      applicationId,
      invitationId,
    );
  }

  @Post('application-invitations/accept')
  @HttpCode(200)
  accept(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: AcceptApplicationInvitationDto,
  ) {
    return this.access.accept(lang, actor, dto);
  }
}
