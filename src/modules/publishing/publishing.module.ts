import { Module } from '@nestjs/common';
import { ApplicationsModule } from '@/modules/applications/applications.module';
import { PublishingController } from '@/modules/publishing/controllers/publishing.controller';
import { PublishingService } from '@/modules/publishing/services/publishing.service';

@Module({
  imports: [ApplicationsModule],
  controllers: [PublishingController],
  providers: [PublishingService],
})
export class PublishingModule {}
