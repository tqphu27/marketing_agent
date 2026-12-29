import { Body, Controller, Get, Injectable, Param, Post, Req } from '@nestjs/common';
import {
  autoIdeaInputSchema, autoIdeaResponseSchema, ideaOptionsSchema, itemKindLabels, mainItemField, newIdeaInputSchema, newIdeaResponseSchema, postFields, usualItemKind, brandFieldQuestion,
  type AutoIdeaInput, type NewIdeaInput, type SessionUser,
} from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Database } from '../../core/database';
import { notFound, ruleViolation } from '../../core/domain-error';
import { ApiError, ZodBody, type AuthenticatedRequest } from '../../core/http';
import { Roles } from '../auth/access.guard';
import { BrandsService } from '../brands/brands.service';
import { BrandAnswerService } from '../knowledge/brand-answers';
import { KnowledgeService, videoStream } from '../knowledge/knowledge.service';
import { refuseHealthClaim } from '../knowledge/health-claims';
import { bannedPhraseIn, bannedReason, hasContactOrPrice } from '../knowledge/text-rules';
import { openOccasions } from '../occasions/open-occasions';
import { SettingsService } from '../settings/settings.service';
import { lockBrand } from './credit-balance';
import { IdeaBank, restOf, type ReadyIdea } from './idea-bank';
import { unnamedItem } from './idea-templates';
import { VideoWorkflow } from './video-workflow';
import { addDays, vnDate } from './week';

const uuid = new ZodBody(z.uuid());
const ideaInput = new ZodBody(newIdeaInputSchema);
const autoInput = new ZodBody(autoIdeaInputSchema);

const fieldLabels = { topic: 'Chủ đề', keyMessage: 'Thông điệp chính', story: 'Câu chuyện' } as const;

export const dishNeeded = () => ruleViolation('DISH_NEEDED', 'Hồ sơ chưa có gì để làm bài. Bạn thêm một món, sản phẩm, dịch vụ hoặc chủ đề trước nhé.');

/** Who tells the story. On a personal channel it is the person, not somebody who works there. */
export const personaOf = (brand: { name: string; channelType: string }, role: string | undefined, name: string) =>
  brand.channelType === 'personal' && role === 'brand_owner' ? name : `${name}, ${role === 'brand_owner' ? 'chủ' : 'người của'} ${brand.name}`;

/**
 * "Làm bài mới": a brand member asks for one storytelling video. The idea is stored and handed to the content line
 * through VideoWorkflow.enqueue, exactly as the seed does; nothing is charged here (the bundle is charged once, later).
 */
@Injectable()
export class IdeasService {
  constructor(
    private readonly database: Database, private readonly brands: BrandsService, private readonly settings: SettingsService,
    private readonly knowledge: KnowledgeService, private readonly workflow: VideoWorkflow,
    private readonly bank: IdeaBank, private readonly answers: BrandAnswerService,
  ) {}

  async options(brandId: string, user: SessionUser) {
    await this.brands.access(user, brandId);
    const [brand, menuItems, branches, answered, questions] = await Promise.all([
      this.database.brand.findUniqueOrThrow({ where: { id: brandId }, select: { channelType: true, industry: true } }),
      this.database.menuItem.findMany({ where: { brandId, archivedAt: null }, orderBy: { name: 'asc' }, select: { id: true, name: true, kind: true, priceVnd: true } }),
      this.database.branch.findMany({ where: { brandId, archivedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, name: true, address: true } }),
      this.database.brandAnswer.findMany({ where: { brandId, status: 'confirmed', field: { in: [...postFields] } }, select: { field: true } }),
      this.knowledge.profileQuestions(this.database, brandId),
    ]);
    const ask = postFields.filter((field) => !answered.some((row) => row.field === field))
      .map((field) => ({ field, question: questions.get(field)?.text ?? brandFieldQuestion(field), hint: questions.get(field)?.hint ?? null }));
    return ideaOptionsSchema.parse({ usualKind: usualItemKind(brand.channelType, brand.industry), menuItems, branches, ask });
  }

  /**
   * "Lên bài giúp mình": the owner brings no idea. The team reads the profile, past posts with their results, confirmed
   * lessons and facts, and stories already told, picks the dish, angle and message, and starts the post. The owner still
   * approves its plan on a card. Without a model: a dish never posted, else the one posted longest ago, with a ready angle.
   */
  async createAuto(brandId: string, input: AutoIdeaInput, user: SessionUser, options: { menuItemId?: string; day?: string; fromChat?: boolean } = {}) {
    await this.brands.requireMember(user, brandId);
    // Saved first, so the pick below already reads them.
    if (input.answers?.length) await this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      await this.answers.fill(tx, brandId, input.answers ?? [], user.id);
    });
    // A dish typed in the form is what the owner wants the post to be about.
    const [known, branches] = await Promise.all([
      this.bank.read(brandId, { menuItemId: options.menuItemId, newDish: input.newDish }),
      this.database.branch.findMany({ where: { brandId, archivedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } }),
    ]);
    const { dishes, posts: ideas, stories } = known;
    if (!dishes.length) throw dishNeeded();
    // Each post takes its own day, so asking for several does not stack them on one morning.
    const busy = new Set(ideas.filter((row) => row.planItem?.status !== 'cancelled').map((row) => vnDate(row.scheduledAt)));
    let day = options.day ?? addDays(vnDate(new Date()), 1);
    while (!options.day && busy.has(day)) day = addDays(day, 1);
    const picked = await this.bank.suggest(known, { occasions: await openOccasions(this.database, known.brand.industry, day) }) ?? [];
    const byPillar = await this.bank.nextByPillar(known, picked, day);
    const { fresh, repeated } = this.bank.allowed(known, [...picked, ...this.bank.byRule(known)]);
    const other = fresh[0] ?? repeated[0];
    const chosen = byPillar ?? { ...other, materialKey: other.story === null ? null : stories[other.story].key };
    const dish = byPillar ? dishes.find((row) => row.id === (byPillar.menuItemId || null)) ?? dishes[0] : dishes[other.dish];

    const uses = (id: string) => ideas.filter((row) => row.branchId === id).length;
    const branchId = [...branches].sort((a, b) => uses(a.id) - uses(b.id))[0]?.id;
    const why = input.newDish ? '' : restOf(known, dish.id) === Infinity ? ` vì ${unnamedItem[dish.kind]} chưa có bài nào` : '';
    const made = await this.create(brandId, {
      ...(dish.id ? { menuItemId: dish.id } : { newDish: input.newDish }), ...(branchId ? { branchId } : input.newBranch ? { newBranch: input.newBranch } : {}),
      topic: chosen.topic, keyMessage: chosen.keyMessage, story: undefined,
    }, user, {
      day, fromChat: options.fromChat, materialKey: chosen.materialKey ?? undefined, fromBank: byPillar ?? undefined,
      note: `Mình chọn ${itemKindLabels[dish.kind].toLowerCase()} ${dish.name}${why}. Chủ đề: «${chosen.topic}»${byPillar?.pillar ? `, thuộc trụ cột ${byPillar.pillar}` : ''}. Mình lập kế hoạch rồi gửi bạn duyệt nhé.`,
    });
    return autoIdeaResponseSchema.parse({ ...made, dish: dish.name, topic: chosen.topic });
  }

  /** The same checks the story card applies, run before anything is saved so the member can still rephrase. */
  private async checkText(tx: Prisma.TransactionClient, brandId: string, input: NewIdeaInput) {
    const { bannedPhrases } = await this.knowledge.resolveFor(tx, brandId, videoStream);
    for (const field of ['topic', 'keyMessage', 'story'] as const) {
      const value = input[field];
      if (!value) continue;
      if (hasContactOrPrice(value)) {
        throw new ApiError(400, 'INVALID_INPUT', `${fieldLabels[field]}: bạn không cần ghi giá, số điện thoại hay địa chỉ. Mình sẽ tự thêm thông tin đúng từ hồ sơ.`);
      }
      const banned = bannedPhraseIn(value, bannedPhrases);
      if (banned) throw new ApiError(400, 'INVALID_INPUT', `${fieldLabels[field]}: bạn viết lại giúp mình, tránh cụm «${banned}» vì ${bannedReason(banned)}.`);
    }
  }

  /**
   * `day` (YYYY-MM-DD) and `fromChat` come from the owner's chat, where their own message already asks for the post.
   * `note` is what the team says when it picked the post itself; `materialKey` is a story told before that it reuses.
   * `fromBank`: the idea it was made from, marked used so the next picks count its pillar.
   */
  async create(brandId: string, input: NewIdeaInput, user: SessionUser, options: { day?: string; fromChat?: boolean; materialKey?: string; note?: string; fromBank?: ReadyIdea } = {}) {
    const { role } = await this.brands.requireMember(user, brandId);
    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      const brand = await tx.brand.findUniqueOrThrow({ where: { id: brandId }, select: { name: true, channelType: true } });
      await this.checkText(tx, brandId, input);
      await this.answers.fill(tx, brandId, [...(input.answers ?? []), ...(input.newDish ? [{ field: mainItemField(brand.channelType), text: input.newDish.name }] : [])], user.id);

      let menuItemId = input.menuItemId;
      if (menuItemId) {
        if (!await tx.menuItem.findFirst({ where: { id: menuItemId, brandId, archivedAt: null }, select: { id: true } })) throw notFound('Không tìm thấy mục này trong hồ sơ.');
      } else if (input.newDish) {
        const { name, kind, priceVnd, note } = input.newDish;
        await refuseHealthClaim(tx, brandId, name, note);
        const existing = await tx.menuItem.findUnique({ where: { brandId_name: { brandId, name } } });
        if (existing && !existing.archivedAt && existing.priceVnd !== priceVnd) throw ruleViolation('DISH_EXISTS', `Hồ sơ đã có «${name}». Bạn chọn trong danh sách nhé.`);
        // Typing the name of a dish no longer sold puts it back on the menu at the price given.
        if (existing?.archivedAt) await tx.menuItem.update({ where: { id: existing.id }, data: { kind, priceVnd, note, archivedAt: null } });
        menuItemId = (existing ?? await tx.menuItem.create({ data: { brandId, name, kind, priceVnd, note } })).id;
      }

      let branchId = input.branchId;
      if (branchId) {
        if (!await tx.branch.findFirst({ where: { id: branchId, brandId, archivedAt: null }, select: { id: true } })) throw notFound('Không tìm thấy địa chỉ.');
      } else if (input.newBranch) {
        const { meta } = await this.settings.get(tx);
        if (!meta.areas.some((area) => area.id === input.newBranch?.areaCode)) throw ruleViolation('UNKNOWN_AREA', 'Chọn lại khu vực.');
        branchId = (await tx.branch.create({ data: { brandId, name: brand.name, ...input.newBranch } })).id;
      }
      if (!menuItemId) throw new ApiError(400, 'INVALID_INPUT', 'Chọn nội dung cho bài.');

      const { business } = await this.settings.get(tx);
      const ideaId = randomUUID();
      // Each idea keeps its own story; without one, the script step asks the brand for it in a card.
      const materialKey = options.materialKey ?? `idea.${ideaId}`;
      if (input.story) await tx.brandMaterial.create({ data: { brandId, key: materialKey, text: input.story, confirmedById: user.id } });
      let day = options.day;
      if (!day) {
        // As in createAuto: with no day asked for, a post takes a morning no other post has.
        const taken = await tx.contentIdea.findMany({
          where: { brandId, scheduledAt: { gt: new Date() }, OR: [{ planItem: null }, { planItem: { status: { not: 'cancelled' } } }] },
          select: { scheduledAt: true },
        });
        const busy = new Set(taken.map((row) => vnDate(row.scheduledAt)));
        day = addDays(vnDate(new Date()), 1);
        while (busy.has(day)) day = addDays(day, 1);
      }
      const scheduledAt = new Date(`${day}T07:30:00+07:00`);
      await tx.contentIdea.create({
        data: {
          id: ideaId, brandId, menuItemId, branchId, topic: input.topic, keyMessage: input.keyMessage, materialKey, scheduledAt,
          personaName: personaOf(brand, role, user.name), credits: business.VIDEO_IDEA_CREDITS,
        },
      });
      if (options.fromBank) {
        const { id, pillar, angle } = options.fromBank;
        const used = await tx.ideaBankItem.updateMany({ where: { id: id || randomUUID(), brandId, status: { not: 'used' } }, data: { status: 'used', ideaId } });
        if (!used.count) await tx.ideaBankItem.create({ data: { brandId, menuItemId, topic: input.topic, keyMessage: input.keyMessage, angle, pillar, status: 'used', ideaId } });
      }
      if (!options.fromChat) {
        const now = Date.now();
        await tx.chatMessage.create({ data: { brandId, role: 'user', authorId: user.id, createdAt: new Date(now), text: options.note ? 'Lên bài giúp mình' : `Làm bài mới: ${input.topic}` } });
        if (options.note) await tx.chatMessage.create({ data: { brandId, role: 'assistant', createdAt: new Date(now + 1), text: options.note } });
      }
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
  @Post('brands/:id/ideas/auto')
  createAuto(@Param('id', uuid) id: string, @Body(autoInput) body: AutoIdeaInput, @Req() request: AuthenticatedRequest) {
    return this.ideas.createAuto(id, body, request.session.user);
  }

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Post('brands/:id/ideas')
  create(@Param('id', uuid) id: string, @Body(ideaInput) body: NewIdeaInput, @Req() request: AuthenticatedRequest) {
    return this.ideas.create(id, body, request.session.user);
  }
}
