import type { LanguageCode } from '@/common/i18n/translations';
import { SUPPORTED_LANGUAGES } from '@/common/i18n/translations';
import type { DefaultJobOptions } from 'bullmq';
import { isEmail } from 'class-validator';

export const AUTH_MAIL_QUEUE = 'auth-mail';

/**
 * Queue-wide delivery policy. Keeping this on the queue means every producer,
 * including legacy callers that inject the queue directly, gets the same retry
 * and retention behaviour unless it explicitly overrides an option.
 */
export const AUTH_MAIL_DEFAULT_JOB_OPTIONS = {
  attempts: 8,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { age: 24 * 60 * 60, count: 1_000 },
  // Failed jobs remain replayable for operators, while both age and count keep
  // Redis usage bounded. BullMQ applies this cleanup on a best-effort basis.
  removeOnFail: { age: 7 * 24 * 60 * 60, count: 5_000 },
  keepLogs: 100,
  stackTraceLimit: 20,
} satisfies DefaultJobOptions;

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

export type WorkspaceInvitationJob = {
  type: 'WORKSPACE_INVITATION';
  to: string;
  language: LanguageCode;
  workspaceName: string;
  invitationUrl: string;
  expiresAt: string;
};

export type PlatformNotificationJob = {
  type: 'PLATFORM_NOTIFICATION';
  to: string;
  title: string;
  message: string;
  actionUrl?: string;
};

export type AuthMailJob =
  | VerifyEmailJob
  | ResetPasswordJob
  | PasswordChangedJob
  | ApplicationInvitationJob
  | WorkspaceInvitationJob
  | PlatformNotificationJob;

const MAX_EMAIL_LENGTH = 254;
const MAX_URL_LENGTH = 4_096;
const MAX_HEADER_VALUE_LENGTH = 200;
const MAX_NOTIFICATION_MESSAGE_LENGTH = 20_000;
const MAX_IP_ADDRESS_LENGTH = 128;
const CANONICAL_ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * Treat queue data as untrusted input. BullMQ payloads can outlive a deploy and
 * operators can replay or edit them, so compile-time types are not a worker
 * boundary. Returning a newly constructed value also prevents unvalidated
 * properties from flowing into a template.
 */
export function parseAuthMailJob(value: unknown): AuthMailJob | null {
  if (!isRecord(value) || !isEmailAddress(value.to)) return null;

  switch (value.type) {
    case 'VERIFY_EMAIL':
      if (
        !hasExpectedKeys(value, [
          'type',
          'to',
          'language',
          'verificationUrl',
          'expiresAt',
        ]) ||
        !isLanguage(value.language) ||
        !isHttpUrl(value.verificationUrl) ||
        !isIsoDate(value.expiresAt)
      )
        return null;
      return {
        type: value.type,
        to: value.to,
        language: value.language,
        verificationUrl: value.verificationUrl,
        expiresAt: value.expiresAt,
      };

    case 'RESET_PASSWORD':
      if (
        !hasExpectedKeys(value, [
          'type',
          'to',
          'language',
          'resetUrl',
          'expiresAt',
        ]) ||
        !isLanguage(value.language) ||
        !isHttpUrl(value.resetUrl) ||
        !isIsoDate(value.expiresAt)
      )
        return null;
      return {
        type: value.type,
        to: value.to,
        language: value.language,
        resetUrl: value.resetUrl,
        expiresAt: value.expiresAt,
      };

    case 'PASSWORD_CHANGED':
      if (
        !hasExpectedKeys(
          value,
          ['type', 'to', 'language', 'changedAt'],
          ['ipAddress'],
        ) ||
        !isLanguage(value.language) ||
        !isIsoDate(value.changedAt) ||
        !isOptionalIpAddress(value.ipAddress)
      )
        return null;
      return {
        type: value.type,
        to: value.to,
        language: value.language,
        changedAt: value.changedAt,
        ...(value.ipAddress === undefined
          ? {}
          : { ipAddress: value.ipAddress }),
      };

    case 'APPLICATION_INVITATION':
      if (
        !hasExpectedKeys(value, [
          'type',
          'to',
          'language',
          'applicationName',
          'invitationUrl',
          'expiresAt',
        ]) ||
        !isLanguage(value.language) ||
        !isHeaderValue(value.applicationName) ||
        !isHttpUrl(value.invitationUrl) ||
        !isIsoDate(value.expiresAt)
      )
        return null;
      return {
        type: value.type,
        to: value.to,
        language: value.language,
        applicationName: value.applicationName,
        invitationUrl: value.invitationUrl,
        expiresAt: value.expiresAt,
      };

    case 'WORKSPACE_INVITATION':
      if (
        !hasExpectedKeys(value, [
          'type',
          'to',
          'language',
          'workspaceName',
          'invitationUrl',
          'expiresAt',
        ]) ||
        !isLanguage(value.language) ||
        !isHeaderValue(value.workspaceName) ||
        !isHttpUrl(value.invitationUrl) ||
        !isIsoDate(value.expiresAt)
      )
        return null;
      return {
        type: value.type,
        to: value.to,
        language: value.language,
        workspaceName: value.workspaceName,
        invitationUrl: value.invitationUrl,
        expiresAt: value.expiresAt,
      };

    case 'PLATFORM_NOTIFICATION':
      if (
        !hasExpectedKeys(
          value,
          ['type', 'to', 'title', 'message'],
          ['actionUrl'],
        ) ||
        !isHeaderValue(value.title) ||
        !isNotificationMessage(value.message) ||
        !isOptionalActionUrl(value.actionUrl)
      )
        return null;
      return {
        type: value.type,
        to: value.to,
        title: value.title,
        message: value.message,
        ...(value.actionUrl === undefined
          ? {}
          : { actionUrl: value.actionUrl }),
      };

    default:
      return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasExpectedKeys(
  value: Record<string, unknown>,
  requiredKeys: readonly string[],
  optionalKeys: readonly string[] = [],
): boolean {
  const allowedKeys = [...requiredKeys, ...optionalKeys];
  return (
    requiredKeys.every((key) => Object.hasOwn(value, key)) &&
    Object.keys(value).every((key) => allowedKeys.includes(key))
  );
}

function isEmailAddress(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_EMAIL_LENGTH &&
    value === value.trim() &&
    !hasHeaderControlCharacter(value) &&
    isEmail(value)
  );
}

function isLanguage(value: unknown): value is LanguageCode {
  return (
    typeof value === 'string' &&
    SUPPORTED_LANGUAGES.includes(value as LanguageCode)
  );
}

function isHeaderValue(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= MAX_HEADER_VALUE_LENGTH &&
    !hasHeaderControlCharacter(value)
  );
}

function isNotificationMessage(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= MAX_NOTIFICATION_MESSAGE_LENGTH &&
    !hasBodyControlCharacter(value)
  );
}

function isHttpUrl(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > MAX_URL_LENGTH ||
    value !== value.trim() ||
    hasHeaderControlCharacter(value)
  )
    return false;

  try {
    const parsed = new URL(value);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.hostname.length > 0
    );
  } catch {
    return false;
  }
}

function isOptionalActionUrl(value: unknown): value is string | undefined {
  if (value === undefined || isHttpUrl(value)) return true;
  return (
    typeof value === 'string' &&
    value.length <= MAX_URL_LENGTH &&
    value === value.trim() &&
    value.startsWith('/') &&
    !value.startsWith('//') &&
    !value.includes('\\') &&
    !hasHeaderControlCharacter(value)
  );
}

function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !CANONICAL_ISO_DATE.test(value))
    return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

function isOptionalIpAddress(value: unknown): value is string | undefined {
  return (
    value === undefined ||
    (typeof value === 'string' &&
      value.trim().length > 0 &&
      value.length <= MAX_IP_ADDRESS_LENGTH &&
      !hasHeaderControlCharacter(value))
  );
}

function hasHeaderControlCharacter(value: string): boolean {
  return Array.from(value).some((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return (
      codePoint <= 31 ||
      (codePoint >= 127 && codePoint <= 159) ||
      codePoint === 0x2028 ||
      codePoint === 0x2029
    );
  });
}

function hasBodyControlCharacter(value: string): boolean {
  return Array.from(value).some((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return (
      (codePoint <= 31 &&
        codePoint !== 9 &&
        codePoint !== 10 &&
        codePoint !== 13) ||
      (codePoint >= 127 && codePoint <= 159)
    );
  });
}
