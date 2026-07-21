import { Module } from '@nestjs/common';
import { ModulesController } from '@/modules/permissions/controllers/modules.controller';
import { PermissionsController } from '@/modules/permissions/controllers/permissions.controller';
import { AuthzCacheService } from '@/modules/permissions/services/authz-cache.service';
import { PermissionCatalogSupportService } from '@/modules/permissions/services/permission-catalog-support.service';
import { ModulesService } from '@/modules/permissions/services/modules.service';
import { PermissionsService } from '@/modules/permissions/services/permissions.service';
import { ModuleRepository } from '@/modules/permissions/repositories/module.repository';
import { PermissionRepository } from '@/modules/permissions/repositories/permission.repository';

@Module({
  controllers: [ModulesController, PermissionsController],
  providers: [
    AuthzCacheService,
    PermissionCatalogSupportService,
    ModuleRepository,
    PermissionRepository,
    ModulesService,
    PermissionsService,
  ],
  exports: [
    AuthzCacheService,
    PermissionCatalogSupportService,
    ModulesService,
    PermissionsService,
  ],
})
export class PermissionsModule {}
