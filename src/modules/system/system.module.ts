import { Module } from '@nestjs/common';
import { DataRetentionService } from '@/modules/system/data-retention.service';
import { SystemController } from '@/modules/system/system.controller';
import { SystemHealthService } from '@/modules/system/system-health.service';

@Module({
  controllers: [SystemController],
  providers: [SystemHealthService, DataRetentionService],
  exports: [SystemHealthService, DataRetentionService],
})
export class SystemModule {}
