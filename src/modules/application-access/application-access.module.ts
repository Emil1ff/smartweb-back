import { Module } from '@nestjs/common';
import { ApplicationsModule } from '@/modules/applications/applications.module';
import { ApplicationAccessController } from '@/modules/application-access/controllers/application-access.controller';
import { ApplicationAccessPolicyService } from '@/modules/application-access/policies/application-access-policy.service';
import { ApplicationAccessService } from '@/modules/application-access/services/application-access.service';

@Module({
  imports: [ApplicationsModule],
  controllers: [ApplicationAccessController],
  providers: [ApplicationAccessPolicyService, ApplicationAccessService],
  exports: [ApplicationAccessPolicyService],
})
export class ApplicationAccessModule {}
