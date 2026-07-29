import { Module } from '@nestjs/common';
import { ApplicationsModule } from '@/modules/applications/applications.module';
import { LandingController } from '@/modules/landing/controllers/landing.controller';
import { LandingService } from '@/modules/landing/services/landing.service';

@Module({
  imports: [ApplicationsModule],
  controllers: [LandingController],
  providers: [LandingService],
  exports: [LandingService],
})
export class LandingModule {}
