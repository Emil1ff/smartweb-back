import { Module } from '@nestjs/common';
import { PlatformIntegrationsController } from '@/modules/integrations/controllers/platform-integrations.controller';
import { IntegrationCredentialVaultService } from '@/modules/integrations/services/integration-credential-vault.service';
import { PlatformIntegrationsService } from '@/modules/integrations/services/platform-integrations.service';

@Module({
  controllers: [PlatformIntegrationsController],
  providers: [IntegrationCredentialVaultService, PlatformIntegrationsService],
  exports: [PlatformIntegrationsService],
})
export class IntegrationsModule {}
