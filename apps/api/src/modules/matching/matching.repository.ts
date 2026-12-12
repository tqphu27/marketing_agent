import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

@Injectable()
export class MatchingRepository {
  approvals(tx: Prisma.TransactionClient, campaignId: string) {
    return tx.candidateApproval.findMany({ where: { campaignId, approved: true }, select: { creatorId: true } });
  }

  async wave(tx: Prisma.TransactionClient, packageId: string, invitedCount: number) {
    const last = await tx.inviteWave.findFirst({ where: { packageId }, orderBy: { waveNo: 'desc' } });
    return tx.inviteWave.create({ data: { packageId, invitedCount, waveNo: (last?.waveNo ?? 0) + 1 } });
  }

  decide(tx: Prisma.TransactionClient, input: { campaignId: string; creatorId: string; approved: boolean; decidedBy: string }) {
    return tx.candidateApproval.upsert({
      where: { campaignId_creatorId: { campaignId: input.campaignId, creatorId: input.creatorId } },
      create: input,
      update: { approved: input.approved, decidedBy: input.decidedBy },
    });
  }
}
