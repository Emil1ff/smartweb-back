import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import type { AuthenticatedUser } from '@/modules/auth/interfaces/authenticated-user.interface';
import { CreatePreviewTokenDto } from '@/modules/publishing/dto/preview.dto';
import { PreviewTokensService } from '@/modules/publishing/services/preview-tokens.service';

@ApiTags('Dashboard builder / Preview tokens')
@ApiBearerAuth()
@ApiParam({ name: 'lang', enum: ['az', 'en', 'ru'] })
@Controller(':lang/applications/:applicationId/preview-tokens')
export class PreviewTokensController {
  constructor(private readonly previews: PreviewTokensService) {}

  @Get()
  list(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.previews.list(lang, actor, applicationId);
  }

  @Post()
  create(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: CreatePreviewTokenDto,
  ) {
    return this.previews.create(lang, actor, applicationId, dto);
  }

  @Delete(':tokenId')
  @HttpCode(200)
  revoke(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('tokenId', ParseUUIDPipe) tokenId: string,
  ) {
    return this.previews.revoke(lang, actor, applicationId, tokenId);
  }
}
