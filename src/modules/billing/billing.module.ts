import { Module, forwardRef } from '@nestjs/common';
import { WorkspacesModule } from '@/modules/workspaces/workspaces.module';
import { NotificationsModule } from '@/modules/notifications/notifications.module';
import { PlatformBillingController } from '@/modules/billing/controllers/platform-billing.controller';
import { WorkspaceBillingController } from '@/modules/billing/controllers/workspace-billing.controller';
import { ManualPaymentProvider } from '@/modules/billing/providers/manual-payment.provider';
import { BillingDunningService } from '@/modules/billing/services/billing-dunning.service';
import { CredentialVaultService } from '@/modules/billing/services/credential-vault.service';
import { PaymentProviderRegistryService } from '@/modules/billing/services/payment-provider-registry.service';
import { PlatformBillingService } from '@/modules/billing/services/platform-billing.service';
import { WorkspaceBillingService } from '@/modules/billing/services/workspace-billing.service';
import { WorkspaceEntitlementService } from '@/modules/billing/services/workspace-entitlement.service';
import { PlatformAccountBillingService } from '@/modules/billing/services/platform-account-billing.service';
import { PlatformBillingAccountService } from '@/modules/billing/services/platform-billing-account.service';

@Module({
  imports: [forwardRef(() => WorkspacesModule), NotificationsModule],
  controllers: [PlatformBillingController, WorkspaceBillingController],
  providers: [
    ManualPaymentProvider,
    CredentialVaultService,
    PaymentProviderRegistryService,
    PlatformBillingService,
    WorkspaceBillingService,
    WorkspaceEntitlementService,
    BillingDunningService,
    PlatformAccountBillingService,
    PlatformBillingAccountService,
  ],
  exports: [
    WorkspaceEntitlementService,
    BillingDunningService,
    PlatformBillingAccountService,
  ],
})
export class BillingModule {}
