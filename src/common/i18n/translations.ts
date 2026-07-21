import azTranslations from '@/common/i18n/locales/az.json';
import enTranslations from '@/common/i18n/locales/en.json';
import ruTranslations from '@/common/i18n/locales/ru.json';

export const SUPPORTED_LANGUAGES = ['az', 'en', 'ru'] as const;
export type LanguageCode = (typeof SUPPORTED_LANGUAGES)[number];
export const DEFAULT_LANGUAGE: LanguageCode = 'az';
export type TranslationKey = keyof typeof enTranslations;

const TRANSLATIONS: Record<LanguageCode, Record<TranslationKey, string>> = {
  az: azTranslations,
  en: enTranslations,
  ru: ruTranslations,
};

export function resolveLanguage(value?: string): LanguageCode {
  const normalized = value?.toLowerCase();
  return SUPPORTED_LANGUAGES.includes(normalized as LanguageCode)
    ? (normalized as LanguageCode)
    : DEFAULT_LANGUAGE;
}

export function translateMessage(
  messageKey: TranslationKey,
  language: LanguageCode,
): string {
  return TRANSLATIONS[language][messageKey];
}

export function buildLocalizedResponse(
  language: LanguageCode,
  options: {
    success: boolean;
    messageKey: TranslationKey;
    data?: Record<string, unknown>;
    service?: string;
    domain?: string;
  },
) {
  return {
    success: options.success,
    language,
    service: options.service,
    domain: options.domain,
    message: translateMessage(options.messageKey, language),
    data: options.data,
  };
}
