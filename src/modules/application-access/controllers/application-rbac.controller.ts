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
} from '@nestjs/common';
import { ApiBearerAuth, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import {
  CreateApplicationRoleDto,
  ReplaceApplicationMemberRolesDto,
  ReplaceApplicationRolePermissionsDto,
  UpdateApplicationRoleDto,
} from '@/modules/application-access/dto/application-access.dto';
import { ApplicationRbacService } from '@/modules/application-access/services/application-rbac.service';

@ApiTags('Application RBAC')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/applications/:applicationId')
export class ApplicationRbacController {
  constructor(private readonly rbac: ApplicationRbacService) {}

  @Get('permissions')
  permissions(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.rbac.permissions(lang, actor, applicationId);
  }

  @Get('roles')
  roles(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.rbac.roles(lang, actor, applicationId);
  }

  @Post('roles')
  createRole(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: CreateApplicationRoleDto,
  ) {
    return this.rbac.createRole(lang, actor, applicationId, dto);
  }

  @Patch('roles/:roleId')
  @HttpCode(200)
  updateRole(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('roleId', ParseUUIDPipe) roleId: string,
    @Body() dto: UpdateApplicationRoleDto,
  ) {
    return this.rbac.updateRole(lang, actor, applicationId, roleId, dto);
  }

  @Delete('roles/:roleId')
  @HttpCode(200)
  deleteRole(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('roleId', ParseUUIDPipe) roleId: string,
  ) {
    return this.rbac.deleteRole(lang, actor, applicationId, roleId);
  }

  @Put('roles/:roleId/permissions')
  @HttpCode(200)
  replacePermissions(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('roleId', ParseUUIDPipe) roleId: string,
    @Body() dto: ReplaceApplicationRolePermissionsDto,
  ) {
    return this.rbac.replacePermissions(
      lang,
      actor,
      applicationId,
      roleId,
      dto,
    );
  }

  @Put('members/:membershipId/roles')
  @HttpCode(200)
  replaceMemberRoles(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('membershipId', ParseUUIDPipe) membershipId: string,
    @Body() dto: ReplaceApplicationMemberRolesDto,
  ) {
    return this.rbac.replaceMemberRoles(
      lang,
      actor,
      applicationId,
      membershipId,
      dto,
    );
  }
}
