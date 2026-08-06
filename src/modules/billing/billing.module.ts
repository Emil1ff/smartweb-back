import { Module, forwardRef } from '@nestjs/common';
import { WorkspacesModule } from '@/modules/workspaces/workspaces.module';
import { PlatformBillingController } from '@/modules/billing/controllers/platform-billing.controller';
import { WorkspaceBillingController } from '@/modules/billing/controllers/workspace-billing.controller';
import { ManualPaymentProvider } from '@/modules/billing/providers/manual-payment.provider';
import { CredentialVaultService } from '@/modules/billing/services/credential-vault.service';
import { PaymentProviderRegistryService } from '@/modules/billing/services/payment-provider-registry.service';
import { PlatformBillingService } from '@/modules/billing/services/platform-billing.service';
import { WorkspaceBillingService } from '@/modules/billing/services/workspace-billing.service';
import { WorkspaceEntitlementService } from '@/modules/billing/services/workspace-entitlement.service';

@Module({
  imports: [forwardRef(() => WorkspacesModule)],
  controllers: [PlatformBillingController, WorkspaceBillingController],
  providers: [
    ManualPaymentProvider,
    CredentialVaultService,
    PaymentProviderRegistryService,
    PlatformBillingService,
    WorkspaceBillingService,
    WorkspaceEntitlementService,
  ],
  exports: [WorkspaceEntitlementService],
})
export class BillingModule {}
