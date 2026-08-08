import { NotificationType } from '@prisma/client';

export const NOTIFICATION_TEMPLATE_KEYS = [
  'BILLING_OVERDUE',
  'SYSTEM_MAINTENANCE',
  'SYSTEM_ANNOUNCEMENT',
  'WELCOME',
  'EMAIL_VERIFICATION_REMINDER',
  'WORKSPACE_STORAGE_THRESHOLD',
  'OUTBOX_FAILURE',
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
  EMAIL_VERIFICATION_REMINDER: {
    key: 'EMAIL_VERIFICATION_REMINDER',
    label: 'Email verification reminder',
    type: NotificationType.WARNING,
    title: 'Verify your email address',
    message:
      'Your SmartWeb email address is still unverified. Verify it to keep account recovery and security notifications available.',
    actionUrl: '/verify-email',
    marketing: false,
    variables: [],
  },
  WORKSPACE_STORAGE_THRESHOLD: {
    key: 'WORKSPACE_STORAGE_THRESHOLD',
    label: 'Workspace storage threshold',
    type: NotificationType.WARNING,
    title: 'Storage usage warning: {{workspaceName}}',
    message:
      '{{workspaceName}} is using {{usedMb}} MB of storage and has reached the configured warning threshold.',
    actionUrl: '/studio/workspaces',
    marketing: false,
    variables: ['workspaceName', 'usedMb'],
  },
  OUTBOX_FAILURE: {
    key: 'OUTBOX_FAILURE',
    label: 'Delivery infrastructure warning',
    type: NotificationType.SECURITY,
    title: 'SmartWeb delivery queue requires attention',
    message:
      '{{failedCount}} event(s) entered the dead-letter queue during the monitored period. Review platform health and integration credentials.',
    actionUrl: '/admin/integrations',
    marketing: false,
    variables: ['failedCount'],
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
