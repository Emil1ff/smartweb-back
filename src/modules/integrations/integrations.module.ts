import { Module } from '@nestjs/common';
import { ResendClient } from '@/modules/integrations/clients/resend.client';
import { PlatformIntegrationsController } from '@/modules/integrations/controllers/platform-integrations.controller';
import { ResendWebhookController } from '@/modules/integrations/controllers/resend-webhook.controller';
import { EmailDeliveryStoreService } from '@/modules/integrations/services/email-delivery-store.service';
import { EmailDeliveryLifecycleService } from '@/modules/integrations/services/email-delivery-lifecycle.service';
import { IntegrationCredentialVaultService } from '@/modules/integrations/services/integration-credential-vault.service';
import { PlatformIntegrationsService } from '@/modules/integrations/services/platform-integrations.service';
import { ResendWebhookService } from '@/modules/integrations/services/resend-webhook.service';

@Module({
  controllers: [PlatformIntegrationsController, ResendWebhookController],
  providers: [
    IntegrationCredentialVaultService,
    PlatformIntegrationsService,
    ResendClient,
    EmailDeliveryLifecycleService,
    EmailDeliveryStoreService,
    ResendWebhookService,
  ],
  exports: [
    PlatformIntegrationsService,
    ResendClient,
    EmailDeliveryLifecycleService,
    EmailDeliveryStoreService,
  ],
})
export class IntegrationsModule {}
