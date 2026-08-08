import { Module } from '@nestjs/common';
import { BillingModule } from '@/modules/billing/billing.module';
import { NotificationAutomationController } from '@/modules/notification-automation/controllers/notification-automation.controller';
import { NotificationAutomationService } from '@/modules/notification-automation/services/notification-automation.service';
import { NotificationsModule } from '@/modules/notifications/notifications.module';

@Module({
  imports: [NotificationsModule, BillingModule],
  controllers: [NotificationAutomationController],
  providers: [NotificationAutomationService],
  exports: [NotificationAutomationService],
})
export class NotificationAutomationModule {}
