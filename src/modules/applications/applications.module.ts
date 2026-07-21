import { Module } from '@nestjs/common';
import { WorkspacesModule } from '@/modules/workspaces/workspaces.module';
import { ApplicationsController } from '@/modules/applications/controllers/applications.controller';
import { PanelsController } from '@/modules/applications/controllers/panels.controller';
import { ApplicationPolicyService } from '@/modules/applications/policies/application-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import { ApplicationsService } from '@/modules/applications/services/applications.service';
import { PanelsService } from '@/modules/applications/services/panels.service';

@Module({
  imports: [WorkspacesModule],
  controllers: [ApplicationsController, PanelsController],
  providers: [
    ApplicationsService,
    ApplicationPolicyService,
    ApplicationMutationService,
    PanelsService,
  ],
  exports: [ApplicationPolicyService, ApplicationMutationService],
})
export class ApplicationsModule {}
