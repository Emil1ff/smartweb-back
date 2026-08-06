import { NotificationType } from '@prisma/client';

export type NotificationChannelPrefs = {
  email: boolean;
  marketing: boolean;
  security: boolean;
};

export const DEFAULT_NOTIFICATION_PREFS: NotificationChannelPrefs = {
  email: true,
  marketing: false,
  security: true,
};

export function allowsInAppNotification(
  prefs: NotificationChannelPrefs | null | undefined,
  options: { marketing: boolean },
): boolean {
  if (!options.marketing) return true;
  return (prefs ?? DEFAULT_NOTIFICATION_PREFS).marketing;
}

/**
 * Email channel gates.
 * SECURITY follows the security preference (schema default true).
 * Marketing-flagged content requires marketing + email.
 * Other types require email.
 */
export function allowsEmailNotification(
  prefs: NotificationChannelPrefs | null | undefined,
  options: { type: NotificationType; marketing: boolean },
): boolean {
  const resolved = prefs ?? DEFAULT_NOTIFICATION_PREFS;
  if (options.type === NotificationType.SECURITY) return resolved.security;
  if (options.marketing) return resolved.marketing && resolved.email;
  return resolved.email;
}
