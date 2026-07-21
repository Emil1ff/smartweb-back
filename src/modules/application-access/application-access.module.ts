import { Module } from '@nestjs/common';
import { ApplicationsModule } from '@/modules/applications/applications.module';
import { ApplicationAccessController } from '@/modules/application-access/controllers/application-access.controller';
import { ApplicationRbacController } from '@/modules/application-access/controllers/application-rbac.controller';
import { ApplicationAccessPolicyService } from '@/modules/application-access/policies/application-access-policy.service';
import { ApplicationRuntimePolicyService } from '@/modules/application-access/policies/application-runtime-policy.service';
import { ApplicationUiPolicyService } from '@/modules/application-access/policies/application-ui-policy.service';
import { ApplicationAccessService } from '@/modules/application-access/services/application-access.service';
import { ApplicationRbacService } from '@/modules/application-access/services/application-rbac.service';
import { ApplicationAccessModeService } from '@/modules/application-access/services/application-access-mode.service';
import { ApplicationAccessModeImpactService } from '@/modules/application-access/services/application-access-mode-impact.service';

@Module({
  imports: [ApplicationsModule],
  controllers: [ApplicationAccessController, ApplicationRbacController],
  providers: [
    ApplicationAccessPolicyService,
    ApplicationRuntimePolicyService,
    ApplicationUiPolicyService,
    ApplicationAccessService,
    ApplicationRbacService,
    ApplicationAccessModeService,
    ApplicationAccessModeImpactService,
  ],
  exports: [
    ApplicationAccessPolicyService,
    ApplicationRuntimePolicyService,
    ApplicationUiPolicyService,
  ],
})
export class ApplicationAccessModule {}
