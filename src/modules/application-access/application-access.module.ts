import { Module } from '@nestjs/common';
import { ApplicationsModule } from '@/modules/applications/applications.module';
import { ApplicationAccessController } from '@/modules/application-access/controllers/application-access.controller';
import { ApplicationRbacController } from '@/modules/application-access/controllers/application-rbac.controller';
import { ApplicationAccessPolicyService } from '@/modules/application-access/policies/application-access-policy.service';
import { ApplicationRuntimePolicyService } from '@/modules/application-access/policies/application-runtime-policy.service';
import { ApplicationAccessService } from '@/modules/application-access/services/application-access.service';
import { ApplicationRbacService } from '@/modules/application-access/services/application-rbac.service';

@Module({
  imports: [ApplicationsModule],
  controllers: [ApplicationAccessController, ApplicationRbacController],
  providers: [
    ApplicationAccessPolicyService,
    ApplicationRuntimePolicyService,
    ApplicationAccessService,
    ApplicationRbacService,
  ],
  exports: [ApplicationAccessPolicyService, ApplicationRuntimePolicyService],
})
export class ApplicationAccessModule {}
