import { Module } from '@nestjs/common';
import { PermissionsModule } from '@/modules/permissions/permissions.module';
import { MyProfileController } from '@/modules/users/controllers/my-profile.controller';
import { ProfileAvatarController } from '@/modules/users/controllers/profile-avatar.controller';
import { UsersController } from '@/modules/users/controllers/users.controller';
import { FileSecurityService } from '@/modules/files/services/file-security.service';
import { LocalObjectStorageService } from '@/modules/files/services/local-object-storage.service';
import { UserAvatarService } from '@/modules/users/services/user-avatar.service';
import { UserLifecycleService } from '@/modules/users/services/user-lifecycle.service';
import { UserPolicyService } from '@/modules/users/services/user-policy.service';
import { UserRolesService } from '@/modules/users/services/user-roles.service';
import { UserSessionInvalidationService } from '@/modules/users/services/user-session-invalidation.service';
import { UserSettingsService } from '@/modules/users/services/user-settings.service';
import { UsersService } from '@/modules/users/services/users.service';

@Module({
  imports: [PermissionsModule],
  controllers: [MyProfileController, ProfileAvatarController, UsersController],
  providers: [
    UsersService,
    UserLifecycleService,
    UserRolesService,
    UserSettingsService,
    UserPolicyService,
    UserSessionInvalidationService,
    UserAvatarService,
    FileSecurityService,
    LocalObjectStorageService,
  ],
  exports: [UsersService, UserPolicyService],
})
export class UsersModule {}
