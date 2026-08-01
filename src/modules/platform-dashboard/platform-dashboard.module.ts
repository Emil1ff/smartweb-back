import { Module } from '@nestjs/common';
import { PlatformDashboardController } from '@/modules/platform-dashboard/platform-dashboard.controller';
import { PlatformDashboardService } from '@/modules/platform-dashboard/platform-dashboard.service';

@Module({
  controllers: [PlatformDashboardController],
  providers: [PlatformDashboardService],
})
export class PlatformDashboardModule {}
