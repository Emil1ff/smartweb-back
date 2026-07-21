import { Module } from '@nestjs/common';
import { ApplicationsModule } from '@/modules/applications/applications.module';
import { BuilderModule } from '@/modules/builder/builder.module';
import { PublishingController } from '@/modules/publishing/controllers/publishing.controller';
import { PublishingService } from '@/modules/publishing/services/publishing.service';

@Module({
  imports: [ApplicationsModule, BuilderModule],
  controllers: [PublishingController],
  providers: [PublishingService],
})
export class PublishingModule {}
