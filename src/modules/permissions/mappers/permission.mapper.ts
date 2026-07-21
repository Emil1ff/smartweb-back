import type { PermissionDetailRecord } from '@/modules/permissions/repositories/permission.repository';

export const mapPermission = (permission: PermissionDetailRecord) => ({
  ...permission,
  usageCount: permission._count.roles,
  effectiveActive: permission.isActive && permission.module.isActive,
});
