import { Injectable } from '@nestjs/common';
import type {
  PaymentCheckoutInput,
  PaymentCheckoutResult,
  PaymentProviderAdapter,
} from '@/modules/billing/interfaces/payment-provider-adapter.interface';

@Injectable()
export class ManualPaymentProvider implements PaymentProviderAdapter {
  readonly key = 'MANUAL';
  readonly requiresSecret = false;

  async validateConfiguration(): Promise<void> {}

  createCheckout(input: PaymentCheckoutInput): Promise<PaymentCheckoutResult> {
    return Promise.resolve({
      status: input.amountMinor === 0 ? 'SUCCEEDED' : 'PENDING',
      instructions: {
        reference: input.transactionId,
        ...(input.publicConfig.instructions
          ? { text: input.publicConfig.instructions }
          : {}),
      },
    });
  }
}
