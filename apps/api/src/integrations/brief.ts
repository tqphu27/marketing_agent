import { Injectable } from '@nestjs/common';

export const AI_BRIEF_PROVIDER = Symbol('campaign.aiBriefProvider');

export interface AiBriefProvider {
  suggest(template: { brief: string; adLabel: string }): Promise<{ brief: string; simulated: true }>;
}

@Injectable()
export class TemplateBriefProvider implements AiBriefProvider {
  async suggest({ brief, adLabel }: { brief: string; adLabel: string }) {
    return { brief: `${brief}\n\nMở đầu caption bằng “${adLabel}”. Chia sẻ đánh giá thật dựa trên trải nghiệm của bạn.`, simulated: true as const };
  }
}
