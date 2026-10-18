import { Module } from '@nestjs/common';
import { ApplicationAccessModule } from '@/modules/application-access/application-access.module';
import { ApplicationsModule } from '@/modules/applications/applications.module';
import { SmartCareController } from '@/modules/smart-care/controllers/smart-care.controller';
import { CareRelationshipPolicyService } from '@/modules/smart-care/policies/care-relationship-policy.service';
import { SmartCareService } from '@/modules/smart-care/services/smart-care.service';

@Module({
  imports: [ApplicationsModule, ApplicationAccessModule],
  controllers: [SmartCareController],
  providers: [SmartCareService, CareRelationshipPolicyService],
  exports: [CareRelationshipPolicyService],
})
export class SmartCareModule {}
