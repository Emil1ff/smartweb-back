import { Module } from '@nestjs/common';
import { ApplicationsModule } from '@/modules/applications/applications.module';
import { AuthModule } from '@/modules/auth/auth.module';
import { ApplicationAccessController } from '@/modules/application-access/controllers/application-access.controller';
import { ApplicationRbacController } from '@/modules/application-access/controllers/application-rbac.controller';
import { ApplicationAccessPolicyService } from '@/modules/application-access/policies/application-access-policy.service';
import { ApplicationRuntimePolicyService } from '@/modules/application-access/policies/application-runtime-policy.service';
import { ApplicationUiPolicyService } from '@/modules/application-access/policies/application-ui-policy.service';
import { ApplicationAccessService } from '@/modules/application-access/services/application-access.service';
import { ApplicationRbacService } from '@/modules/application-access/services/application-rbac.service';
import { ApplicationAccessModeService } from '@/modules/application-access/services/application-access-mode.service';
import { ApplicationAccessModeImpactService } from '@/modules/application-access/services/application-access-mode-impact.service';
import { ApplicationRegistrationController } from '@/modules/application-access/controllers/application-registration.controller';
import { ApplicationRegistrationService } from '@/modules/application-access/services/application-registration.service';
import { ApplicationRegistrationRoleService } from '@/modules/application-access/services/application-registration-role.service';

@Module({
  imports: [ApplicationsModule, AuthModule],
  controllers: [
    ApplicationAccessController,
    ApplicationRbacController,
    ApplicationRegistrationController,
  ],
  providers: [
    ApplicationAccessPolicyService,
    ApplicationRuntimePolicyService,
    ApplicationUiPolicyService,
    ApplicationAccessService,
    ApplicationRbacService,
    ApplicationAccessModeService,
    ApplicationAccessModeImpactService,
    ApplicationRegistrationRoleService,
    ApplicationRegistrationService,
  ],
  exports: [
    ApplicationAccessPolicyService,
    ApplicationRuntimePolicyService,
    ApplicationUiPolicyService,
  ],
})
export class ApplicationAccessModule {}
