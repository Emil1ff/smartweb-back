export type PermissionRegistryEntry = {
  code: string;
  name: string;
  action: string;
  group?: string;
};

export type ModuleRegistryEntry = {
  code: string;
  name: string;
  icon: string;
  order: number;
  permissions: PermissionRegistryEntry[];
};

export const PERMISSION_REGISTRY: ModuleRegistryEntry[] = [
  {
    code: 'Modules',
    name: 'Modules',
    icon: 'boxes',
    order: 10,
    permissions: ['View', 'Create', 'Update', 'Activate', 'Deactivate'].map(
      (action) => ({
        code: `Modules.${action}`,
        name: `${action} modules`,
        action,
        group: 'Permission catalog',
      }),
    ),
  },
  {
    code: 'Permissions',
    name: 'Permissions',
    icon: 'key-round',
    order: 20,
    permissions: ['View', 'Create', 'Update', 'Activate', 'Deactivate'].map(
      (action) => ({
        code: `Permissions.${action}`,
        name: `${action} permissions`,
        action,
        group: 'Permission catalog',
      }),
    ),
  },
  {
    code: 'Audit',
    name: 'Audit',
    icon: 'file-clock',
    order: 30,
    permissions: ['View'].map((action) => ({
      code: `Audit.${action}`,
      name: `${action} platform audit logs`,
      action,
      group: 'Platform monitoring',
    })),
  },
  {
    code: 'Users',
    name: 'Users',
    icon: 'users',
    order: 40,
    permissions: [
      'View',
      'Create',
      'Update',
      'Delete',
      'Restore',
      'Activate',
      'Deactivate',
      'Lock',
      'Unlock',
      'AssignRole',
      'Export',
    ].map((action) => ({
      code: `Users.${action}`,
      name: `${action} users`,
      action,
      group: 'User management',
    })),
  },
  {
    code: 'Roles',
    name: 'Roles',
    icon: 'shield-check',
    order: 50,
    permissions: [
      'View',
      'Create',
      'Update',
      'Delete',
      'Activate',
      'Deactivate',
      'AssignPermissions',
      'ViewUsers',
    ].map((action) => ({
      code: `Roles.${action}`,
      name: `${action} roles`,
      action,
      group: 'Role management',
    })),
  },
  {
    code: 'Notifications',
    name: 'Notifications',
    icon: 'bell-ring',
    order: 60,
    permissions: ['Send', 'ViewSent', 'ManageAutomation'].map((action) => ({
      code: `Notifications.${action}`,
      name: `${action} platform notifications`,
      action,
      group: 'Platform communication',
    })),
  },
  {
    code: 'Applications',
    name: 'Applications',
    icon: 'layout-template',
    order: 70,
    permissions: ['View', 'Create', 'Update', 'Delete', 'Publish'].map(
      (action) => ({
        code: `Applications.${action}`,
        name: `${action} dashboard applications`,
        action,
        group: 'Dashboard builder',
      }),
    ),
  },
  {
    code: 'Builder',
    name: 'Builder',
    icon: 'blocks',
    order: 80,
    permissions: ['View', 'EditPages', 'EditSchema', 'ManagePanels'].map(
      (action) => ({
        code: `Builder.${action}`,
        name: `${action} application builder`,
        action,
        group: 'Dashboard builder',
      }),
    ),
  },
  {
    code: 'Records',
    name: 'Records',
    icon: 'database',
    order: 90,
    permissions: ['View', 'Create', 'Update', 'Delete'].map((action) => ({
      code: `Records.${action}`,
      name: `${action} application records`,
      action,
      group: 'Dynamic data engine',
    })),
  },
  {
    code: 'Workspaces',
    name: 'Workspaces',
    icon: 'briefcase',
    order: 100,
    permissions: ['View', 'Manage'].map((action) => ({
      code: `Workspaces.${action}`,
      name: `${action} platform workspaces`,
      action,
      group: 'Platform monitoring',
    })),
  },
  {
    code: 'Sites',
    name: 'Sites',
    icon: 'globe-2',
    order: 105,
    permissions: ['View'].map((action) => ({
      code: `Sites.${action}`,
      name: `${action} the published sites catalog`,
      action,
      group: 'Platform monitoring',
    })),
  },
  {
    code: 'Billing',
    name: 'Billing',
    icon: 'credit-card',
    order: 110,
    permissions: ['View', 'Manage'].map((action) => ({
      code: `Billing.${action}`,
      name: `${action} plans, providers and subscriptions`,
      action,
      group: 'Commercial',
    })),
  },
  {
    code: 'Capabilities',
    name: 'Capabilities',
    icon: 'puzzle',
    order: 120,
    permissions: ['View', 'Manage'].map((action) => ({
      code: `Capabilities.${action}`,
      name: `${action} the platform capability center`,
      action,
      group: 'Commercial',
    })),
  },
  {
    code: 'Integrations',
    name: 'Integrations',
    icon: 'plug-zap',
    order: 130,
    permissions: ['View', 'Manage'].map((action) => ({
      code: `Integrations.${action}`,
      name: `${action} system integrations and secrets`,
      action,
      group: 'Commercial',
    })),
  },
  {
    code: 'Marketing',
    name: 'Marketing',
    icon: 'megaphone',
    order: 140,
    permissions: ['View', 'Manage'].map((action) => ({
      code: `Marketing.${action}`,
      name: `${action} the root-managed marketing site`,
      action,
      group: 'Commercial',
    })),
  },
];
