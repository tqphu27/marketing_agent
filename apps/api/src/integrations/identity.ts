import { Injectable } from '@nestjs/common';

export const IDENTITY_PROVIDER = Symbol('campaign.identity');

export interface IdentityProvider {
  submit(input: { type: 'brand' | 'creator'; id: string }): Promise<{ status: 'pending'; simulated: true }>;
}

@Injectable()
export class ManualIdentityProvider implements IdentityProvider {
  async submit() {
    return { status: 'pending' as const, simulated: true as const };
  }
}
