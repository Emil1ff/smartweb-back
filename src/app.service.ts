import { Injectable } from '@nestjs/common';
import {
  buildLocalizedResponse,
  resolveLanguage,
} from '@/common/i18n/translations';

@Injectable()
export class AppService {
  getStatus(lang: string) {
    return buildLocalizedResponse(resolveLanguage(lang), {
      success: true,
      messageKey: 'system.status',
      service: 'smart-back',
      domain: 'Identity & IAM',
    });
  }
}
