import { Body, Controller, Get, Injectable, Param, Post, Req } from '@nestjs/common';
import { ideaOptionsSchema, newIdeaInputSchema, newIdeaResponseSchema, type NewIdeaInput, type SessionUser } from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Database } from '../../core/database';
import { notFound, ruleViolation } from '../../core/domain-error';
import { ApiError, ZodBody, type AuthenticatedRequest } from '../../core/http';
import { Roles } from '../auth/access.guard';
import { BrandsService } from '../brands/brands.service';
import { KnowledgeService, videoStream } from '../knowledge/knowledge.service';
import { bannedPhraseIn, hasContactOrPrice } from '../knowledge/text-rules';
import { SettingsService } from '../settings/settings.service';
import { lockBrand } from './credit-balance';
import { VideoWorkflow } from './video-workflow';
import { addDays, vnDate } from './week';

const uuid = new ZodBody(z.uuid());
const ideaInput = new ZodBody(newIdeaInputSchema);

/** What one storytelling video costs, as in the seeded sample, until pricing lives in Settings. */
export const VIDEO_IDEA_CREDITS = 10;

const fieldLabels = { topic: 'Chủ đề', keyMessage: 'Thông điệp chính', story: 'Câu chuyện' } as const;

/**
 * "Làm bài mới": a brand member asks for one storytelling video. The idea is stored and handed to the content line
 * through VideoWorkflow.enqueue, exactly as the seed does; nothing is charged here (the bundle is charged once, later).
 */
@Injectable()
export class IdeasService {
  constructor(
    private readonly database: Database, private readonly brands: BrandsService, private readonly settings: SettingsService,
    private readonly knowledge: KnowledgeService, private readonly workflow: VideoWorkflow,
  ) {}

  async options(brandId: string, user: SessionUser) {
    await this.brands.access(user, brandId);
    const [menuItems, branches] = await Promise.all([
      this.database.menuItem.findMany({ where: { brandId }, orderBy: { name: 'asc' }, select: { id: true, name: true, priceVnd: true } }),
      this.database.branch.findMany({ where: { brandId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, name: true, address: true } }),
    ]);
    return ideaOptionsSchema.parse({ menuItems, branches });
  }

  /** The same checks the story card applies, run before anything is saved so the member can still rephrase. */
  private async checkText(tx: Prisma.TransactionClient, brandId: string, input: NewIdeaInput) {
    const { bannedPhrases } = await this.knowledge.resolveFor(tx, brandId, videoStream);
    for (const field of ['topic', 'keyMessage', 'story'] as const) {
      const value = input[field];
      if (!value) continue;
      if (hasContactOrPrice(value)) {
        throw new ApiError(400, 'INVALID_INPUT', `${fieldLabels[field]}: bạn không cần ghi giá, số điện thoại hay địa chỉ. Mình sẽ tự thêm thông tin đúng từ hồ sơ quán.`);
      }
      const banned = bannedPhraseIn(value, bannedPhrases);
      if (banned) throw new ApiError(400, 'INVALID_INPUT', `${fieldLabels[field]}: bạn viết lại giúp mình, tránh cụm «${banned}» vì quảng cáo không được so sánh tuyệt đối khi chưa có bằng chứng.`);
    }
  }

  async create(brandId: string, input: NewIdeaInput, user: SessionUser) {
    const { role } = await this.brands.requireMember(user, brandId);
    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      const brand = await tx.brand.findUniqueOrThrow({ where: { id: brandId }, select: { name: true } });
      await this.checkText(tx, brandId, input);

      let menuItemId = input.menuItemId;
      if (menuItemId) {
        if (!await tx.menuItem.findFirst({ where: { id: menuItemId, brandId }, select: { id: true } })) throw notFound('Không tìm thấy món.');
      } else if (input.newDish) {
        const { name, priceVnd } = input.newDish;
        const existing = await tx.menuItem.findUnique({ where: { brandId_name: { brandId, name } } });
        if (existing && existing.priceVnd !== priceVnd) throw ruleViolation('DISH_EXISTS', `Quán đã có món «${name}». Bạn chọn món đó trong danh sách.`);
        menuItemId = (existing ?? await tx.menuItem.create({ data: { brandId, name, priceVnd } })).id;
      }

      let branchId = input.branchId;
      if (branchId) {
        if (!await tx.branch.findFirst({ where: { id: branchId, brandId }, select: { id: true } })) throw notFound('Không tìm thấy địa chỉ quán.');
      } else if (input.newBranch) {
        const { meta } = await this.settings.get(tx);
        if (!meta.areas.some((area) => area.id === input.newBranch?.areaCode)) throw ruleViolation('UNKNOWN_AREA', 'Chọn lại khu vực.');
        branchId = (await tx.branch.create({ data: { brandId, name: brand.name, ...input.newBranch } })).id;
      }
      if (!menuItemId || !branchId) throw new ApiError(400, 'INVALID_INPUT', 'Chọn món và địa chỉ quán.');

      const ideaId = randomUUID();
      // Each idea keeps its own story; without one, the script step asks the brand for it in a card.
      const materialKey = `idea.${ideaId}`;
      if (input.story) await tx.brandMaterial.create({ data: { brandId, key: materialKey, text: input.story, confirmedById: user.id } });
      const scheduledAt = new Date(`${addDays(vnDate(new Date()), 1)}T07:30:00+07:00`);
      await tx.contentIdea.create({
        data: {
          id: ideaId, brandId, menuItemId, branchId, topic: input.topic, keyMessage: input.keyMessage, materialKey, scheduledAt,
          personaName: `${user.name}, ${role === 'brand_owner' ? 'chủ' : 'người của'} ${brand.name}`, credits: VIDEO_IDEA_CREDITS,
        },
      });
      await tx.chatMessage.create({ data: { brandId, role: 'user', authorId: user.id, text: `Làm bài mới: ${input.topic}` } });
      await this.workflow.enqueue(tx, brandId, ideaId, 'plan_draft', undefined, { actor: 'owner', actorId: user.id });
      return newIdeaResponseSchema.parse({ ideaId, scheduledAt: scheduledAt.toISOString() });
    });
  }
}

@Controller()
export class IdeasController {
  constructor(private readonly ideas: IdeasService) {}

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Get('brands/:id/idea-options')
  options(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.ideas.options(id, request.session.user);
  }

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Post('brands/:id/ideas')
  create(@Param('id', uuid) id: string, @Body(ideaInput) body: NewIdeaInput, @Req() request: AuthenticatedRequest) {
    return this.ideas.create(id, body, request.session.user);
  }
}
