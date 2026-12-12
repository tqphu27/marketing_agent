import { Controller, Get, Module } from '@nestjs/common';
import { showcaseCampaignId, showcaseDraftIds, showcaseSchema } from '@campaign/shared';
import { Database } from '../../core/database';
import { Public } from '../auth/access.guard';
import { slotStates } from '../tasks/tasks.machine';

const demoThumbnails = ['/demo/banh-cuon.webp', '/demo/buoi-sang.webp', '/demo/tu-bep-den-ban.webp'];

@Controller('showcase')
class ShowcaseController {
  constructor(private readonly database: Database) {}

  @Public()
  @Get()
  async get() {
    const campaign = await this.database.campaign.findFirst({
      where: { id: showcaseCampaignId, isDemo: true },
      select: {
        name: true, status: true, endAt: true,
        packages: { select: { slots: true, dueAt: true, _count: { select: { tasks: { where: { status: { in: slotStates } } } } } } },
      },
    });
    if (!campaign) return null;

    // Publish only the explicitly seeded drafts, never files uploaded by a user.
    const drafts = await this.database.submission.findMany({
      where: { id: { in: showcaseDraftIds }, type: 'draft', review: null, task: { status: 'in_review', workPackage: { campaignId: showcaseCampaignId } } },
      select: { id: true, caption: true, task: { select: { creator: { select: { user: { select: { name: true } } } } } } },
      orderBy: { id: 'asc' },
    });
    const deadline = campaign.packages.reduce<Date | null>((earliest, item) =>
      !earliest || item.dueAt < earliest ? item.dueAt : earliest, campaign.endAt);
    return showcaseSchema.parse({
      campaign: {
        name: campaign.name, status: campaign.status, deadline: deadline?.toISOString() ?? null,
        slots: campaign.packages.reduce((count, item) => count + item.slots, 0),
        assigned: campaign.packages.reduce((count, item) => count + item._count.tasks, 0),
      },
      reviews: drafts.map((draft) => ({
        id: draft.id, name: draft.caption ?? 'Bản nháp', creator: draft.task.creator.user.name,
        thumbnail: demoThumbnails[showcaseDraftIds.indexOf(draft.id)] ?? null,
      })),
    });
  }
}

@Module({ controllers: [ShowcaseController] })
export class ShowcaseModule {}
