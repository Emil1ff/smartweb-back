import { Module } from '@nestjs/common';
import { ApplicationsModule } from '@/modules/applications/applications.module';
import { BuilderModule } from '@/modules/builder/builder.module';
import { PublishingController } from '@/modules/publishing/controllers/publishing.controller';
import { PreviewRuntimeController } from '@/modules/publishing/controllers/preview-runtime.controller';
import { PreviewTokensController } from '@/modules/publishing/controllers/preview-tokens.controller';
import { PreviewRuntimeService } from '@/modules/publishing/services/preview-runtime.service';
import { PreviewTokensService } from '@/modules/publishing/services/preview-tokens.service';
import { PublishingCompilerService } from '@/modules/publishing/services/publishing-compiler.service';
import { PublishingService } from '@/modules/publishing/services/publishing.service';

@Module({
  imports: [ApplicationsModule, BuilderModule],
  controllers: [
    PublishingController,
    PreviewTokensController,
    PreviewRuntimeController,
  ],
  providers: [
    PublishingCompilerService,
    PublishingService,
    PreviewTokensService,
    PreviewRuntimeService,
  ],
})
export class PublishingModule {}
