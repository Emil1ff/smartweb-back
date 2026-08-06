import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { Public } from '@/common/decorators/public.decorator';
import type { AuthenticatedUser } from '@/common/guards/jwt-auth.guard';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import { UserAvatarService } from '@/modules/users/services/user-avatar.service';

@ApiTags('Users / Profile avatar')
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/users')
export class ProfileAvatarController {
  constructor(private readonly avatars: UserAvatarService) {}

  @Post('me/avatar')
  @ApiBearerAuth()
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    }),
  )
  upload(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.avatars.upload(lang, actor, file);
  }

  @Delete('me/avatar')
  @HttpCode(200)
  @ApiBearerAuth()
  remove(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.avatars.remove(lang, actor);
  }

  @Get(':userId/avatar')
  @Public()
  async content(
    @Param('lang', SupportedLanguagePipe) _lang: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Res() response: Response,
  ) {
    const avatar = await this.avatars.content(userId);
    response.setHeader('Content-Type', avatar.mimeType);
    response.setHeader('Content-Length', avatar.content.length);
    response.setHeader('Cache-Control', 'public, max-age=3600, no-transform');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.send(avatar.content);
  }
}
