import { Module } from '@nestjs/common';
import {
  PlatformMarketingAdminController,
  PlatformMarketingPublicController,
} from '@/modules/platform-marketing/controllers/platform-marketing.controller';
import { PlatformMarketingService } from '@/modules/platform-marketing/services/platform-marketing.service';

@Module({
  controllers: [
    PlatformMarketingPublicController,
    PlatformMarketingAdminController,
  ],
  providers: [PlatformMarketingService],
})
export class PlatformMarketingModule {}
