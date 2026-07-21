import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '@/common/decorators/public.decorator';
import { SupportedLanguagePipe } from '@/common/pipes/supported-language.pipe';
import { ConfirmEmailVerificationDto } from '@/modules/auth/dto/verification/confirm-email-verification.dto';
import { RequestEmailVerificationDto } from '@/modules/auth/dto/verification/request-email-verification.dto';
import { EmailVerificationService } from '@/modules/auth/services/verification/email-verification.service';

@ApiTags('Auth - Verification')
@Controller(':lang/auth/verify-email')
export class VerificationController {
  constructor(private readonly service: EmailVerificationService) {}
  @Post('request')
  @Public()
  @HttpCode(HttpStatus.ACCEPTED)
  request(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Body() dto: RequestEmailVerificationDto,
  ) {
    return this.service.request(lang, dto);
  }
  @Post('confirm')
  @Public()
  @HttpCode(HttpStatus.OK)
  confirm(
    @Param('lang', SupportedLanguagePipe) lang: string,
    @Body() dto: ConfirmEmailVerificationDto,
  ) {
    return this.service.confirm(lang, dto);
  }
}
