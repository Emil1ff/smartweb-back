import type { LanguageCode } from '@/common/i18n/translations';

export const AUTH_MAIL_QUEUE = 'auth-mail';

export type VerifyEmailJob = {
  type: 'VERIFY_EMAIL';
  to: string;
  language: LanguageCode;
  verificationUrl: string;
  expiresAt: string;
};

export type ResetPasswordJob = {
  type: 'RESET_PASSWORD';
  to: string;
  language: LanguageCode;
  resetUrl: string;
  expiresAt: string;
};

export type PasswordChangedJob = {
  type: 'PASSWORD_CHANGED';
  to: string;
  language: LanguageCode;
  changedAt: string;
  ipAddress?: string;
};

export type ApplicationInvitationJob = {
  type: 'APPLICATION_INVITATION';
  to: string;
  language: LanguageCode;
  applicationName: string;
  invitationUrl: string;
  expiresAt: string;
};

export type PlatformNotificationJob = {
  type: 'PLATFORM_NOTIFICATION';
  to: string;
  language: LanguageCode;
  title: string;
  message: string;
  actionUrl?: string;
};

export type AuthMailJob =
  | VerifyEmailJob
  | ResetPasswordJob
  | PasswordChangedJob
  | ApplicationInvitationJob
  | PlatformNotificationJob;
