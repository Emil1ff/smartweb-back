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
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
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
import {
  CreateModuleDto,
  ListModulesDto,
  UpdateModuleDto,
} from '@/modules/permissions/dto/module.dto';
import { ModulesService } from '@/modules/permissions/services/modules.service';

@ApiTags('Permission Modules')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/modules')
export class ModulesController {
  constructor(private readonly service: ModulesService) {}

  @Get()
  @Permissions('Modules.View')
  @ApiOperation({ summary: 'List permission modules and grouped permissions' })
  async list(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Query() query: ListModulesDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.service.list(lang, query);
    const catalogVersion = result.data?.catalogVersion;
    const version = typeof catalogVersion === 'string' ? catalogVersion : '0';
    response.setHeader(
      'ETag',
      `W/"${Buffer.from(version).toString('base64url')}"`,
    );
    return result;
  }

  @Post()
  @Permissions('Modules.Create')
  create(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateModuleDto,
  ) {
    return this.service.create(lang, actor, dto);
  }

  @Get(':id')
  @Permissions('Modules.View')
  get(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.get(lang, id);
  }

  @Patch(':id')
  @HttpCode(200)
  @Permissions('Modules.Update')
  update(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateModuleDto,
  ) {
    return this.service.update(lang, actor, id, dto);
  }

  @Post(':id/activate')
  @HttpCode(200)
  @Permissions('Modules.Activate')
  activate(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.activate(lang, actor, id);
  }

  @Post(':id/deactivate')
  @HttpCode(200)
  @Permissions('Modules.Deactivate')
  deactivate(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.deactivate(lang, actor, id);
  }
}
