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
import { Permissions } from '@/common/decorators/permissions.decorator';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import { CreateUserDto } from '@/modules/users/dto/create-user.dto';
import { ListUsersDto } from '@/modules/users/dto/list-users.dto';
import { LockUserDto } from '@/modules/users/dto/lock-user.dto';
import { ReplaceUserRolesDto } from '@/modules/users/dto/replace-user-roles.dto';
import { UpdateUserDto } from '@/modules/users/dto/update-user.dto';
import { UserLifecycleService } from '@/modules/users/services/user-lifecycle.service';
import { UserRolesService } from '@/modules/users/services/user-roles.service';
import { UsersService } from '@/modules/users/services/users.service';

@ApiTags('Users')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/users')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly lifecycle: UserLifecycleService,
    private readonly roles: UserRolesService,
  ) {}

  @Get()
  @Permissions('Users.View')
  @ApiOperation({ summary: 'List users' })
  list(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Query() query: ListUsersDto,
  ) {
    return this.users.list(lang, query);
  }

  @Post()
  @Permissions('Users.Create')
  @ApiOperation({ summary: 'Create a user' })
  create(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateUserDto,
  ) {
    return this.users.create(lang, actor, dto);
  }

  @Get(':id')
  @Permissions('Users.View')
  @ApiOperation({ summary: 'Get a user' })
  get(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.users.get(lang, id);
  }

  @Patch(':id')
  @HttpCode(200)
  @Permissions('Users.Update')
  @ApiOperation({ summary: 'Update safe user fields' })
  update(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserDto,
  ) {
    return this.users.update(lang, actor, id, dto);
  }

  @Delete(':id')
  @HttpCode(200)
  @Permissions('Users.Delete')
  @ApiOperation({ summary: 'Soft-delete a user' })
  remove(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.lifecycle.remove(lang, actor, id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @Permissions('Users.Restore')
  restore(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.lifecycle.restore(lang, actor, id);
  }

  @Post(':id/activate')
  @HttpCode(200)
  @Permissions('Users.Activate')
  activate(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.lifecycle.activate(lang, actor, id);
  }

  @Post(':id/deactivate')
  @HttpCode(200)
  @Permissions('Users.Deactivate')
  deactivate(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.lifecycle.deactivate(lang, actor, id);
  }

  @Post(':id/lock')
  @HttpCode(200)
  @Permissions('Users.Lock')
  lock(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LockUserDto,
  ) {
    return this.lifecycle.lock(lang, actor, id, dto);
  }

  @Post(':id/unlock')
  @HttpCode(200)
  @Permissions('Users.Unlock')
  unlock(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.lifecycle.unlock(lang, actor, id);
  }

  @Get(':id/roles')
  @Permissions('Users.View')
  userRoles(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.roles.list(lang, id);
  }

  @Put(':id/roles')
  @HttpCode(200)
  @Permissions('Users.AssignRole')
  replaceRoles(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReplaceUserRolesDto,
  ) {
    return this.roles.replace(lang, actor, id, dto);
  }
}
