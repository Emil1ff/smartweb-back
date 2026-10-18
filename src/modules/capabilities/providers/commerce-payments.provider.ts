import { Injectable, OnModuleInit } from '@nestjs/common';
import type {
  CapabilityProvider,
  CapabilityProviderContext,
  CapabilityValidationIssue,
} from '@/modules/capabilities/interfaces/capability-provider.interface';
import { CapabilityRegistryService } from '@/modules/capabilities/services/capability-registry.service';

function configString(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

@Injectable()
export class CommercePaymentsProvider
  implements CapabilityProvider, OnModuleInit
{
  readonly key = 'commerce.payments-billing';
  readonly version = 1;

  constructor(private readonly registry: CapabilityRegistryService) {}

  onModuleInit(): void {
    this.registry.registerProvider(this);
  }

  validateConfig(config: Record<string, unknown>): CapabilityValidationIssue[] {
    const issues: CapabilityValidationIssue[] = [];
    if (
      config.currency !== undefined &&
      (typeof config.currency !== 'string' ||
        !/^[A-Z]{3}$/.test(config.currency))
    )
      issues.push({
        path: 'config.currency',
        code: 'CAPABILITY_CURRENCY_INVALID',
        message: 'currency must be an uppercase ISO-4217 code.',
      });
    if (
      config.paymentMode !== undefined &&
      (typeof config.paymentMode !== 'string' ||
        !['TEST', 'LIVE'].includes(config.paymentMode.toUpperCase()))
    )
      issues.push({
        path: 'config.paymentMode',
        code: 'CAPABILITY_PAYMENT_MODE_INVALID',
        message: 'paymentMode must be TEST or LIVE.',
      });
    if (
      config.collectBillingAddress !== undefined &&
      typeof config.collectBillingAddress !== 'boolean'
    )
      issues.push({
        path: 'config.collectBillingAddress',
        code: 'CAPABILITY_BILLING_ADDRESS_INVALID',
        message: 'collectBillingAddress must be boolean.',
      });
    return issues;
  }

  manifest(context: CapabilityProviderContext) {
    const mode = configString(context.config.paymentMode, 'TEST').toUpperCase();
    return {
      provider: 'smartweb.native.commerce-payments',
      currency: configString(context.config.currency, 'AZN').toUpperCase(),
      paymentProvider: configString(context.config.paymentProvider, 'MANUAL'),
      mode,
      simulated: mode === 'TEST',
      collectBillingAddress: context.config.collectBillingAddress === true,
      workspaceCommerceRequired: true,
      secretsManagedByRoot: true,
    };
  }

  bootstrap(context: CapabilityProviderContext) {
    return this.manifest(context);
  }
}
