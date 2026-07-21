import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';
import { LanguageCode, SUPPORTED_LANGUAGES } from '@/common/i18n/translations';

@Injectable()
export class SupportedLanguagePipe implements PipeTransform<
  string,
  LanguageCode
> {
  transform(value: string): LanguageCode {
    const language = value?.toLowerCase() as LanguageCode;
    if (!SUPPORTED_LANGUAGES.includes(language)) {
      throw new BadRequestException({
        code: 'LANGUAGE_NOT_SUPPORTED',
        message: 'Supported languages are az, en and ru.',
      });
    }
    return language;
  }
}
