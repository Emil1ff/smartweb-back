export const APPLICATION_SYSTEM_PERMISSIONS = {
  AUDIT_VIEW: {
    code: 'system.audit.View',
    name: 'View application audit',
    description: 'View audit events created by other application members.',
  },
} as const;

export const APPLICATION_SYSTEM_PAGE_BINDINGS = {
  profile: {
    resource: 'application-member-profile',
    read: 'GET /system/profile',
    write: 'PATCH /system/profile',
  },
  notifications: {
    resource: 'application-notifications',
    read: 'GET /system/notifications',
    write: 'POST /system/notifications/read-all',
  },
  audit: {
    resource: 'application-audit',
    read: 'GET /system/audit',
  },
  settings: {
    resource: 'application-settings',
    read: 'GET /system/settings',
    write: 'PATCH /system/settings',
  },
} as const;
