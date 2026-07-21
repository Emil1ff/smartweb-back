import type { ModuleCatalogRecord } from '@/modules/permissions/repositories/module.repository';

export const mapModuleCatalog = (module: ModuleCatalogRecord) => ({
  ...module,
  permissions: module.permissions.map((permission) => ({
    ...permission,
    effectiveActive: module.isActive && permission.isActive,
    usageCount: permission._count.roles,
  })),
});
