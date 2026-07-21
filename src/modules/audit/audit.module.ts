import { Module } from '@nestjs/common';
import { AuditController } from '@/modules/audit/controllers/audit.controller';
import { AuditService } from '@/modules/audit/services/audit.service';

@Module({
  controllers: [AuditController],
  providers: [AuditService],
})
export class AuditModule {}
