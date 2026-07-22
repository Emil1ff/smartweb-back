import { ApplicationAccessMode, BuilderPageType } from '@prisma/client';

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
  members: {
    resource: 'application-members',
    read: 'GET /members',
    write: 'PATCH /members/:membershipId',
  },
  access: {
    resource: 'application-rbac',
    read: 'GET /roles; GET /permissions',
    write: 'POST /roles; PUT /roles/:roleId/permissions',
  },
} as const;

export const APPLICATION_OWNER_ONLY_POLICY = {
  ownerOnly: true,
} as const;

export type ApplicationSystemPageDefinition = {
  key: string;
  name: string;
  slug: string;
  type: BuilderPageType;
  isHome?: boolean;
  binding?: (typeof APPLICATION_SYSTEM_PAGE_BINDINGS)[keyof typeof APPLICATION_SYSTEM_PAGE_BINDINGS];
  accessPolicy?: typeof APPLICATION_OWNER_ONLY_POLICY;
  rbacOnly?: boolean;
};

export const APPLICATION_SYSTEM_PAGES: readonly ApplicationSystemPageDefinition[] =
  [
    {
      key: 'home',
      name: 'Dashboard',
      slug: 'home',
      type: BuilderPageType.DASHBOARD,
      isHome: true,
    },
    {
      key: 'profile',
      name: 'Profile',
      slug: 'profile',
      type: BuilderPageType.SYSTEM,
      binding: APPLICATION_SYSTEM_PAGE_BINDINGS.profile,
    },
    {
      key: 'notifications',
      name: 'Notifications',
      slug: 'notifications',
      type: BuilderPageType.SYSTEM,
      binding: APPLICATION_SYSTEM_PAGE_BINDINGS.notifications,
    },
    {
      key: 'audit',
      name: 'Audit logs',
      slug: 'audit',
      type: BuilderPageType.SYSTEM,
      binding: APPLICATION_SYSTEM_PAGE_BINDINGS.audit,
    },
    {
      key: 'settings',
      name: 'Settings',
      slug: 'settings',
      type: BuilderPageType.SYSTEM,
      binding: APPLICATION_SYSTEM_PAGE_BINDINGS.settings,
      accessPolicy: APPLICATION_OWNER_ONLY_POLICY,
    },
    {
      key: 'users',
      name: 'Users',
      slug: 'users',
      type: BuilderPageType.SYSTEM,
      binding: APPLICATION_SYSTEM_PAGE_BINDINGS.members,
      accessPolicy: APPLICATION_OWNER_ONLY_POLICY,
      rbacOnly: true,
    },
    {
      key: 'roles',
      name: 'Roles and permissions',
      slug: 'roles',
      type: BuilderPageType.SYSTEM,
      binding: APPLICATION_SYSTEM_PAGE_BINDINGS.access,
      accessPolicy: APPLICATION_OWNER_ONLY_POLICY,
      rbacOnly: true,
    },
  ];

export function applicationSystemPages(mode: ApplicationAccessMode) {
  return APPLICATION_SYSTEM_PAGES.filter(
    (page) => !page.rbacOnly || mode === ApplicationAccessMode.RBAC,
  );
}
