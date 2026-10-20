import { Module } from '@nestjs/common';
import { BillingModule } from '@/modules/billing/billing.module';
import { WorkspacesModule } from '@/modules/workspaces/workspaces.module';
import { ApplicationsController } from '@/modules/applications/controllers/applications.controller';
import { PanelsController } from '@/modules/applications/controllers/panels.controller';
import { ApplicationPolicyService } from '@/modules/applications/policies/application-policy.service';
import { ApplicationMutationService } from '@/modules/applications/services/application-mutation.service';
import { ApplicationsService } from '@/modules/applications/services/applications.service';
import { PanelsService } from '@/modules/applications/services/panels.service';
import { ApplicationCatalogController } from '@/modules/applications/controllers/application-catalog.controller';
import { ApplicationCatalogService } from '@/modules/applications/services/application-catalog.service';
import { ApplicationCatalogValidatorService } from '@/modules/applications/services/application-catalog-validator.service';
import { ApplicationTemplateMaterializerService } from '@/modules/applications/services/application-template-materializer.service';
import { ApplicationUrlService } from '@/modules/applications/services/application-url.service';
import { PlatformApplicationsController } from '@/modules/applications/controllers/platform-applications.controller';

@Module({
  imports: [WorkspacesModule, BillingModule],
  controllers: [
    ApplicationsController,
    PlatformApplicationsController,
    PanelsController,
    ApplicationCatalogController,
  ],
  providers: [
    ApplicationsService,
    ApplicationPolicyService,
    ApplicationMutationService,
    PanelsService,
    ApplicationCatalogService,
    ApplicationCatalogValidatorService,
    ApplicationTemplateMaterializerService,
    ApplicationUrlService,
  ],
  exports: [
    ApplicationPolicyService,
    ApplicationMutationService,
    ApplicationCatalogValidatorService,
    ApplicationTemplateMaterializerService,
    ApplicationUrlService,
  ],
})
export class ApplicationsModule {}
