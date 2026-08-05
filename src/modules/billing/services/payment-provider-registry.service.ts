import { Injectable } from '@nestjs/common';
import type { PaymentProviderAdapter } from '@/modules/billing/interfaces/payment-provider-adapter.interface';
import { ManualPaymentProvider } from '@/modules/billing/providers/manual-payment.provider';

@Injectable()
export class PaymentProviderRegistryService {
  private readonly providers: Map<string, PaymentProviderAdapter>;

  constructor(manual: ManualPaymentProvider) {
    this.providers = new Map([[manual.key, manual]]);
  }

  get(key: string): PaymentProviderAdapter | undefined {
    return this.providers.get(key.toUpperCase());
  }

  keys(): string[] {
    return [...this.providers.keys()];
  }
}
