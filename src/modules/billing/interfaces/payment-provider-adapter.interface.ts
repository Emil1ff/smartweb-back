export interface PaymentCheckoutInput {
  workspaceId: string;
  invoiceId: string;
  transactionId: string;
  amountMinor: number;
  currency: string;
  description: string;
  idempotencyKey: string;
  publicConfig: Record<string, unknown>;
  credentials?: { secretKey?: string; webhookSecret?: string };
}

export interface PaymentCheckoutResult {
  status: 'PENDING' | 'REQUIRES_ACTION' | 'SUCCEEDED';
  externalPaymentId?: string;
  checkoutUrl?: string;
  instructions?: Record<string, unknown>;
}

export interface PaymentProviderAdapter {
  readonly key: string;
  readonly requiresSecret: boolean;
  validateConfiguration(input: {
    publicConfig: Record<string, unknown>;
    credentials?: { secretKey?: string; webhookSecret?: string };
  }): Promise<void>;
  createCheckout(input: PaymentCheckoutInput): Promise<PaymentCheckoutResult>;
}
