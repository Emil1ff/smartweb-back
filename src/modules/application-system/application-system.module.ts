import { Module } from '@nestjs/common';
import { ApplicationsModule } from '@/modules/applications/applications.module';
import { ApplicationAccessModule } from '@/modules/application-access/application-access.module';
import { ApplicationSystemController } from '@/modules/application-system/controllers/application-system.controller';
import { ApplicationMemberSystemService } from '@/modules/application-system/services/application-member-system.service';
import { ApplicationSystemSettingsService } from '@/modules/application-system/services/application-system-settings.service';
import { ApplicationSystemNotificationsService } from '@/modules/application-system/services/application-system-notifications.service';
import { ApplicationSystemAuditService } from '@/modules/application-system/services/application-system-audit.service';

@Module({
  imports: [ApplicationsModule, ApplicationAccessModule],
  controllers: [ApplicationSystemController],
  providers: [
    ApplicationMemberSystemService,
    ApplicationSystemSettingsService,
    ApplicationSystemNotificationsService,
    ApplicationSystemAuditService,
  ],
})
export class ApplicationSystemModule {}
