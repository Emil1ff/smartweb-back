import { NotificationType } from '@prisma/client';

export const NOTIFICATION_TEMPLATE_KEYS = [
  'BILLING_OVERDUE',
  'SYSTEM_MAINTENANCE',
  'SYSTEM_ANNOUNCEMENT',
  'WELCOME',
] as const;

export type NotificationTemplateKey =
  (typeof NOTIFICATION_TEMPLATE_KEYS)[number];

export type NotificationTemplateDefinition = {
  key: NotificationTemplateKey;
  label: string;
  type: NotificationType;
  title: string;
  message: string;
  actionUrl?: string;
  /** When true, marketing preference gates in-app and email delivery. */
  marketing: boolean;
  variables: string[];
};

export const NOTIFICATION_TEMPLATES: Record<
  NotificationTemplateKey,
  NotificationTemplateDefinition
> = {
  BILLING_OVERDUE: {
    key: 'BILLING_OVERDUE',
    label: 'Billing overdue',
    type: NotificationType.WARNING,
    title: 'Payment overdue: {{workspaceName}}',
    message:
      'Your subscription for {{workspaceName}} is past due. Update payment details to restore full access.',
    actionUrl: '/studio/workspaces',
    marketing: false,
    variables: ['workspaceName'],
  },
  SYSTEM_MAINTENANCE: {
    key: 'SYSTEM_MAINTENANCE',
    label: 'System maintenance',
    type: NotificationType.SYSTEM,
    title: 'Scheduled maintenance',
    message:
      'SmartWeb will undergo planned maintenance. Some features may be temporarily unavailable. We apologize for the inconvenience.',
    marketing: true,
    variables: [],
  },
  SYSTEM_ANNOUNCEMENT: {
    key: 'SYSTEM_ANNOUNCEMENT',
    label: 'System announcement',
    type: NotificationType.SYSTEM,
    title: '{{title}}',
    message: '{{body}}',
    marketing: true,
    variables: ['title', 'body'],
  },
  WELCOME: {
    key: 'WELCOME',
    label: 'Welcome',
    type: NotificationType.SUCCESS,
    title: 'Welcome to SmartWeb, {{name}}',
    message:
      'Your account is ready. Explore workspaces and start building with SmartWeb.',
    actionUrl: '/studio/workspaces',
    marketing: false,
    variables: ['name'],
  },
};

export function isNotificationTemplateKey(
  value: string,
): value is NotificationTemplateKey {
  return (NOTIFICATION_TEMPLATE_KEYS as readonly string[]).includes(value);
}

export function renderNotificationTemplate(
  key: NotificationTemplateKey,
  vars: Record<string, string> = {},
): {
  title: string;
  message: string;
  type: NotificationType;
  actionUrl?: string;
  marketing: boolean;
} {
  const template = NOTIFICATION_TEMPLATES[key];
  const replace = (input: string) =>
    input.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
      const value = vars[name];
      return value != null && value !== '' ? value : `{{${name}}}`;
    });
  return {
    title: replace(template.title).slice(0, 160),
    message: replace(template.message).slice(0, 2000),
    type: template.type,
    actionUrl: template.actionUrl,
    marketing: template.marketing,
  };
}

export function listNotificationTemplates() {
  return Object.values(NOTIFICATION_TEMPLATES).map((template) => ({
    key: template.key,
    label: template.label,
    type: template.type,
    title: template.title,
    message: template.message,
    actionUrl: template.actionUrl ?? null,
    marketing: template.marketing,
    variables: template.variables,
  }));
}
