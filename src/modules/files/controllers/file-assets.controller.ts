import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { Public } from '@/modules/auth/decorators/public.decorator';
import {
  CreateFileAccessUrlDto,
  DeleteFileAssetDto,
  FileAccessTokenQueryDto,
  UploadFileAssetDto,
} from '@/modules/files/dto/file-asset.dto';
import { FileAssetsService } from '@/modules/files/services/file-assets.service';

@ApiTags('Application files')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/applications/:applicationId/assets')
export class FileAssetsController {
  constructor(private readonly files: FileAssetsService) {}

  @Post()
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary' },
        access: { type: 'string' },
        modelKey: { type: 'string' },
        fieldKey: { type: 'string' },
      },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 100 * 1024 * 1024, files: 1 },
    }),
  )
  upload(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: UploadFileAssetDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.files.upload(lang, actor, applicationId, dto, file);
  }

  @Get()
  list(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.files.list(lang, actor, applicationId);
  }

  @Get('content')
  @Public()
  async content(
    @Param('lang', SupportedLanguagePipe) _lang: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Query() query: FileAccessTokenQueryDto,
    @Res() response: Response,
  ) {
    const { asset, content } = await this.files.content(
      applicationId,
      query.token,
    );
    response.setHeader('Content-Type', asset.mimeType);
    response.setHeader('Content-Length', content.length);
    response.setHeader(
      'Content-Disposition',
      `inline; filename*=UTF-8''${encodeURIComponent(asset.originalName)}`,
    );
    response.setHeader('Cache-Control', 'private, max-age=60, no-transform');
    response.send(content);
  }

  @Get(':assetId/public-content')
  @Public()
  async publicContent(
    @Param('lang', SupportedLanguagePipe) _lang: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @Res() response: Response,
  ) {
    const { asset, content } = await this.files.publicContent(
      applicationId,
      assetId,
    );
    response.setHeader('Content-Type', asset.mimeType);
    response.setHeader('Content-Length', content.length);
    response.setHeader('Content-Disposition', 'inline');
    response.setHeader(
      'Cache-Control',
      'public, max-age=3600, stale-while-revalidate=86400, no-transform',
    );
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.send(content);
  }

  @Get(':assetId')
  get(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('assetId', ParseUUIDPipe) assetId: string,
  ) {
    return this.files.get(lang, actor, applicationId, assetId);
  }

  @Post(':assetId/access-url')
  @HttpCode(200)
  accessUrl(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @Body() dto: CreateFileAccessUrlDto,
  ) {
    return this.files.accessUrl(lang, actor, applicationId, assetId, dto);
  }

  @Delete(':assetId')
  @HttpCode(200)
  remove(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @Body() dto: DeleteFileAssetDto,
  ) {
    return this.files.remove(lang, actor, applicationId, assetId, dto);
  }
}
