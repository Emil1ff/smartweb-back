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
import { ApiBearerAuth, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { Permissions } from '@/common/decorators/permissions.decorator';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import {
  CreatePermissionDto,
  ListPermissionsDto,
  UpdatePermissionDto,
} from '@/modules/permissions/dto/permission.dto';
import { PermissionsService } from '@/modules/permissions/services/permissions.service';

@ApiTags('Permissions')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/permissions')
export class PermissionsController {
  constructor(private readonly service: PermissionsService) {}

  @Get()
  @Permissions('Permissions.View')
  list(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Query() query: ListPermissionsDto,
  ) {
    return this.service.list(lang, query);
  }

  @Post()
  @Permissions('Permissions.Create')
  create(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreatePermissionDto,
  ) {
    return this.service.create(lang, actor, dto);
  }

  @Get(':id')
  @Permissions('Permissions.View')
  get(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.get(lang, id);
  }

  @Patch(':id')
  @HttpCode(200)
  @Permissions('Permissions.Update')
  update(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePermissionDto,
  ) {
    return this.service.update(lang, actor, id, dto);
  }

  @Post(':id/activate')
  @HttpCode(200)
  @Permissions('Permissions.Activate')
  activate(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.activate(lang, actor, id);
  }

  @Post(':id/deactivate')
  @HttpCode(200)
  @Permissions('Permissions.Deactivate')
  deactivate(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.deactivate(lang, actor, id);
  }
}
