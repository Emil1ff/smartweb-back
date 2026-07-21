import { Module } from '@nestjs/common';
import { PermissionsModule } from '@/modules/permissions/permissions.module';
import { RolesController } from '@/modules/roles/controllers/roles.controller';
import { RolePermissionsService } from '@/modules/roles/services/role-permissions.service';
import { RolesService } from '@/modules/roles/services/roles.service';

@Module({
  imports: [PermissionsModule],
  controllers: [RolesController],
  providers: [RolesService, RolePermissionsService],
  exports: [RolesService, RolePermissionsService],
})
export class RolesModule {}
