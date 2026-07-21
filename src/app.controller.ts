import { Controller, Get, Param } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { AppService } from '@/app.service';
import { Public } from '@/common/decorators/public.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';

@ApiTags('System')
@Controller(':lang')
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  @Public()
  @ApiParam({ name: 'lang', example: 'az', enum: ['az', 'en', 'ru'] })
  @ApiOperation({ summary: 'Get service status' })
  getStatus(@Param('lang', SupportedLanguagePipe) lang: string) {
    return this.appService.getStatus(lang);
  }
}
