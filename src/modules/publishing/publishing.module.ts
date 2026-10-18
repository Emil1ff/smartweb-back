import { Module } from '@nestjs/common';
import { ApplicationsModule } from '@/modules/applications/applications.module';
import { ApplicationAccessModule } from '@/modules/application-access/application-access.module';
import { BuilderModule } from '@/modules/builder/builder.module';
import { CapabilitiesModule } from '@/modules/capabilities/capabilities.module';
import { PublishingController } from '@/modules/publishing/controllers/publishing.controller';
import { PreviewRuntimeController } from '@/modules/publishing/controllers/preview-runtime.controller';
import { PreviewTokensController } from '@/modules/publishing/controllers/preview-tokens.controller';
import { PreviewRuntimeService } from '@/modules/publishing/services/preview-runtime.service';
import { PreviewTokensService } from '@/modules/publishing/services/preview-tokens.service';
import { PublishingCompilerService } from '@/modules/publishing/services/publishing-compiler.service';
import { PublishingService } from '@/modules/publishing/services/publishing.service';
import { ApplicationRuntimeController } from '@/modules/publishing/controllers/application-runtime.controller';
import { ApplicationRuntimeService } from '@/modules/publishing/services/application-runtime.service';
import { HostedRuntimeController } from '@/modules/publishing/controllers/hosted-runtime.controller';
import { DomainRoutingService } from '@/modules/publishing/services/domain-routing.service';
import { HostedRuntimeService } from '@/modules/publishing/services/hosted-runtime.service';
import { LandingRuntimeController } from '@/modules/publishing/controllers/landing-runtime.controller';
import { LandingRuntimePresenter } from '@/modules/publishing/services/landing-runtime.presenter';
import { LandingRuntimeService } from '@/modules/publishing/services/landing-runtime.service';
import { PublicSitesController } from '@/modules/publishing/controllers/public-sites.controller';
import { PublicSitesService } from '@/modules/publishing/services/public-sites.service';
import { DataSchemaModule } from '@/modules/data-schema/data-schema.module';

@Module({
  imports: [
    ApplicationsModule,
    BuilderModule,
    ApplicationAccessModule,
    CapabilitiesModule,
    DataSchemaModule,
  ],
  controllers: [
    PublishingController,
    PreviewTokensController,
    PreviewRuntimeController,
    ApplicationRuntimeController,
    HostedRuntimeController,
    LandingRuntimeController,
    PublicSitesController,
  ],
  providers: [
    PublishingCompilerService,
    PublishingService,
    PreviewTokensService,
    PreviewRuntimeService,
    ApplicationRuntimeService,
    DomainRoutingService,
    HostedRuntimeService,
    LandingRuntimePresenter,
    LandingRuntimeService,
    PublicSitesService,
  ],
})
export class PublishingModule {}
