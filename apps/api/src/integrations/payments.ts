import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';

export const PAYMENT_PROVIDER = Symbol('campaign.paymentProvider');

export interface PaymentProvider {
  confirm(input: { amount: bigint; key: string }): Promise<{ reference: string; provider: string; simulated: true }>;
}

@Injectable()
export class SimulatedPaymentProvider implements PaymentProvider {
  async confirm({ key }: { amount: bigint; key: string }) {
    const digest = createHash('sha256').update(key).digest('hex').slice(0, 24);
    return { reference: `demo-${digest}`, provider: 'simulated', simulated: true as const };
  }
}
