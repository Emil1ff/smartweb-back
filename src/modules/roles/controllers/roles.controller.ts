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
import { ApiBearerAuth, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { Permissions } from '@/common/decorators/permissions.decorator';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import {
  CreateRoleDto,
  ListRolesDto,
  ReplaceRolePermissionsDto,
  UpdateRoleDto,
} from '@/modules/roles/dto/role.dto';
import { RolePermissionsService } from '@/modules/roles/services/role-permissions.service';
import { RolesService } from '@/modules/roles/services/roles.service';

@ApiTags('Roles')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/roles')
export class RolesController {
  constructor(
    private readonly roles: RolesService,
    private readonly rolePermissions: RolePermissionsService,
  ) {}

  @Get()
  @Permissions('Roles.View')
  list(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Query() query: ListRolesDto,
  ) {
    return this.roles.list(lang, query);
  }
  @Post()
  @Permissions('Roles.Create')
  create(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateRoleDto,
  ) {
    return this.roles.create(lang, actor, dto);
  }
  @Get(':id')
  @Permissions('Roles.View')
  get(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.roles.get(lang, id);
  }
  @Patch(':id')
  @Permissions('Roles.Update')
  update(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRoleDto,
  ) {
    return this.roles.update(lang, actor, id, dto);
  }
  @Delete(':id')
  @HttpCode(200)
  @Permissions('Roles.Delete')
  remove(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.roles.remove(lang, actor, id);
  }
  @Post(':id/activate')
  @HttpCode(200)
  @Permissions('Roles.Activate')
  activate(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.roles.setStatus(lang, actor, id, true);
  }
  @Post(':id/deactivate')
  @HttpCode(200)
  @Permissions('Roles.Deactivate')
  deactivate(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.roles.setStatus(lang, actor, id, false);
  }
  @Get(':id/permissions')
  @Permissions('Roles.View')
  permissions(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.rolePermissions.get(lang, id);
  }
  @Put(':id/permissions')
  @Permissions('Roles.AssignPermissions')
  replacePermissions(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReplaceRolePermissionsDto,
  ) {
    return this.rolePermissions.replace(lang, actor, id, dto);
  }
  @Get(':id/users')
  @Permissions('Roles.ViewUsers')
  users(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.roles.users(lang, id);
  }
}
