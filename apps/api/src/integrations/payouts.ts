import { Injectable } from '@nestjs/common';

export const PAYOUT_PROVIDER = Symbol('campaign.payoutProvider');

export interface PayoutProvider {
  record(input: { reference: string; amount: bigint }): Promise<{ reference: string; simulated: true }>;
}

@Injectable()
export class ManualPayoutProvider implements PayoutProvider {
  async record({ reference }: { reference: string }) {
    return { reference, simulated: true as const };
  }
}
