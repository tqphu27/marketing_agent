import { Body, Controller, Delete, Get, HttpCode, Inject, Injectable, Param, Post, Put, Req } from '@nestjs/common';
import {
  brandFieldQuestion, brandFieldOptional, brandFieldRequired, brandFields, brandFieldSchema, brandProfileSchema, mainItemField, profileAddressInputSchema, profileAnswerInputSchema, profileVoiceInputSchema, profileBasicsInputSchema, profileDishInputSchema, profileStoryInputSchema, subIndustryLabels,
  cardBodySchemas, itemKindLabels, itemKindSchema, linksInputSchema, profileChangeSchema, usualItemKind, type ProfileChange, type BrandField, type LinksInput, type ProfileAddressInput, type ProfileAnswerInput, type ProfileVoiceInput, type ProfileBasicsInput, type ProfileDishInput, type ProfileStoryInput, type SessionUser,
} from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Database } from '../../core/database';
import { conflict, notFound, ruleViolation } from '../../core/domain-error';
import { ApiError, ZodBody, type AuthenticatedRequest } from '../../core/http';
import { Roles } from '../auth/access.guard';
import { BrandsService } from '../brands/brands.service';
import { KnowledgeService, videoStream } from '../knowledge/knowledge.service';
import { BrandAnswerService } from '../knowledge/brand-answers';
import { refuseHealthClaim } from '../knowledge/health-claims';
import { bannedPhraseIn, bannedReason, hasContactOrPrice } from '../knowledge/text-rules';
import { SettingsService } from '../settings/settings.service';
import { CONFIG, type Config } from '../../core/config';
import { createAssistantCard } from './assistant-cards';
import { lockBrand } from './credit-balance';
import { foldName, LinkProfileService, readingCard } from './link-profile';

type Tx = Prisma.TransactionClient;
const vnd = (value: number | null) => (value === null ? 'chưa có giá' : `${value.toLocaleString('vi-VN')}đ`);

/**
 * "Hồ sơ": members edit what posts are made from (name and kind of channel, dishes, addresses, true stories). A dish or
 * address that already has posts is hidden instead of deleted. Posts already written keep the facts they were written with.
 */
@Injectable()
export class BrandProfileService {
  constructor(
    private readonly database: Database, private readonly brands: BrandsService,
    private readonly settings: SettingsService, private readonly knowledge: KnowledgeService,
    private readonly answers: BrandAnswerService, private readonly links: LinkProfileService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  async get(brandId: string, user: SessionUser) {
    const { member } = await this.brands.access(user, brandId);
    return this.read(this.database, brandId, member);
  }

  private async read(db: Tx, brandId: string, canEdit: boolean) {
    const brand = await db.brand.findUniqueOrThrow({
      where: { id: brandId },
      select: {
        name: true, channelType: true, industry: true, subIndustry: true, version: true,
        menuItems: { orderBy: { name: 'asc' }, select: { id: true, name: true, kind: true, priceVnd: true, note: true, archivedAt: true, _count: { select: { ideas: true } } } },
        branches: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { id: true, name: true, address: true, areaCode: true, archivedAt: true, _count: { select: { contentIdeas: true } } },
        },
        brandMaterials: { orderBy: { key: 'asc' }, select: { id: true, key: true, text: true } },
        contentIdeas: { orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }], select: { materialKey: true, topic: true } },
      },
    });
    const rows = await db.brandAnswer.findMany({ where: { brandId, status: { in: ['confirmed', 'proposed'] } }, select: { id: true, field: true, text: true, source: true, status: true } });
    const questions = await this.knowledge.profileQuestions(db, brandId);
    const at = (field: BrandField, status: string) => rows.find((row) => row.field === field && row.status === status) ?? null;
    const topics = new Map(brand.contentIdeas.map((idea) => [idea.materialKey, idea.topic]));
    return brandProfileSchema.parse({
      readingLinks: Boolean(await readingCard(db, brandId)), canEdit, name: brand.name, channelType: brand.channelType, industry: brand.industry, subIndustry: brand.subIndustry, version: brand.version,
      dishes: brand.menuItems.map(({ _count, archivedAt, ...row }) => ({ ...row, posts: _count.ideas, archived: archivedAt !== null })),
      addresses: brand.branches.map(({ _count, archivedAt, ...row }) => ({ ...row, posts: _count.contentIdeas, archived: archivedAt !== null })),
      stories: brand.brandMaterials.map((row) => ({ id: row.id, text: row.text, usedFor: topics.get(row.key) ?? null })),
      fields: brandFields.map((field) => {
        const asked = questions.get(field);
        return {
          field, question: asked?.text ?? brandFieldQuestion(field), hint: asked?.hint ?? null,
          required: asked?.required ?? brandFieldRequired(field, brand.channelType), optional: brandFieldOptional(field, brand.channelType),
          answer: at(field, 'confirmed'), proposal: at(field, 'proposed'),
        };
      }),
      voice: await this.knowledge.brandVoice(db, brandId),
    });
  }

  /** Every change: members only, one at a time per brand (also against a post being started), and the new profile comes back. */
  private async change(brandId: string, user: SessionUser, run: (tx: Tx) => Promise<void>) {
    await this.brands.requireMember(user, brandId);
    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      await run(tx);
      return this.read(tx, brandId, true);
    });
  }

  saveBasics(brandId: string, input: ProfileBasicsInput, user: SessionUser) {
    return this.change(brandId, user, async (tx) => {
      const { meta } = await this.settings.get(tx);
      if (!meta.industries.some((row) => row.id === input.industry)) throw ruleViolation('UNKNOWN_INDUSTRY', 'Chọn lại ngành.');
      const current = await tx.brand.findUniqueOrThrow({ where: { id: brandId }, select: { industry: true, subIndustry: true } });
      // A code set earlier by staff that is not on the list may stay, as long as the industry does.
      const kept = input.subIndustry === current.subIndustry && input.industry === current.industry;
      if (input.subIndustry && !kept && !Object.hasOwn(subIndustryLabels[input.industry] ?? {}, input.subIndustry)) {
        throw ruleViolation('UNKNOWN_SUB_INDUSTRY', 'Chọn lại loại hình.');
      }
      const { version, ...data } = input;
      const saved = await tx.brand.updateMany({ where: { id: brandId, version }, data: { ...data, version: { increment: 1 } } });
      if (!saved.count) throw conflict();
    });
  }

  saveDish(brandId: string, input: ProfileDishInput, user: SessionUser, id?: string) {
    return this.change(brandId, user, (tx) => this.putDish(tx, brandId, input, id));
  }

  /** The survey's "what do you sell or talk about": the first thing to post about, and the profile's answer to the same question. */
  saveMainItem(brandId: string, input: ProfileDishInput, user: SessionUser) {
    return this.change(brandId, user, async (tx) => {
      await this.putDish(tx, brandId, input);
      const { channelType } = await tx.brand.findUniqueOrThrow({ where: { id: brandId }, select: { channelType: true } });
      await this.answers.fill(tx, brandId, [{ field: mainItemField(channelType), text: input.name }], user.id);
    });
  }

  /** "Điền từ link": the same job as the chat's first card; what it finds waits on a card and in the profile. */
  readLinks(brandId: string, input: LinksInput, user: SessionUser) {
    return this.change(brandId, user, (tx) => this.links.request(tx, brandId, input.links, user.id));
  }

  private async putDish(tx: Tx, brandId: string, input: ProfileDishInput, id?: string) {
    if (id && !await tx.menuItem.findFirst({ where: { id, brandId, archivedAt: null }, select: { id: true } })) throw notFound('Không tìm thấy mục này trong hồ sơ.');
    const menu = await tx.menuItem.findMany({ where: { brandId }, select: { id: true, name: true, archivedAt: true } });
    const same = this.checkName(menu, input.name, id);
    // Adding a dish no longer sold puts the old one back, so its posts stay attached to it.
    const target = id ?? same?.id;
    await refuseHealthClaim(tx, brandId, input.name, input.note);
    if (target) await tx.menuItem.update({ where: { id: target }, data: { ...input, archivedAt: null } });
    else await tx.menuItem.create({ data: { brandId, ...input } });
  }

  /** One name once per brand. Returns the hidden item of that name, which adding it again puts back. */
  private checkName(menu: { id: string; name: string; archivedAt: Date | null }[], name: string, id?: string) {
    const same = menu.find((row) => row.id !== id && foldName(row.name) === foldName(name));
    if (same && (id || !same.archivedAt)) {
      throw ruleViolation('DISH_EXISTS', same.archivedAt ? `«${same.name}» đang ở mục ngừng dùng. Bạn dùng lại hoặc đặt tên khác.` : `Hồ sơ đã có «${same.name}».`);
    }
    return same;
  }

  removeDish(brandId: string, id: string, user: SessionUser) {
    return this.change(brandId, user, (tx) => this.stopDish(tx, brandId, id));
  }

  private async stopDish(tx: Tx, brandId: string, id: string) {
    const dish = await tx.menuItem.findFirst({ where: { id, brandId }, select: { archivedAt: true, _count: { select: { ideas: true } } } });
    if (!dish) throw notFound('Không tìm thấy mục này trong hồ sơ.');
    if (!dish._count.ideas) await tx.menuItem.delete({ where: { id } });
    else if (!dish.archivedAt) await tx.menuItem.update({ where: { id }, data: { archivedAt: new Date() } });
  }

  /**
   * A change asked for in the chat: checked like the page's own, then put on a "Đúng không?" card. The profile changes only
   * when a member says yes. A second change to the same thing joins the one still waiting, on one newer card.
   */
  proposeChange(brandId: string, asked: ProfileChange) {
    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      const now = new Date();
      const pending = (await tx.actionCard.findMany({ where: { brandId, kind: 'fact_review', state: 'pending', expiresAt: { gt: now } }, select: { id: true, payload: true } }))
        .flatMap((card) => {
          const change = cardBodySchemas.fact_review.safeParse((card.payload as { body?: unknown }).body).data?.change;
          return change ? [{ id: card.id, change }] : [];
        });
      const about = (change: ProfileChange) => change.type === 'address' || change.type === 'address_stop' ? `address:${change.id ?? foldName(change.type === 'address' ? change.set.address ?? '' : '')}`
        : change.type === 'story' ? `story:${foldName(change.text)}`
        : change.type === 'item' && !change.id ? `new:${foldName(change.set.name ?? '')}` : `item:${change.id}`;
      const older = pending.find((row) => about(row.change) === about(asked));
      const change = older?.change.type === 'item' && asked.type === 'item' ? { ...asked, set: { ...older.change.set, ...asked.set } }
        : older?.change.type === 'address' && asked.type === 'address' ? { ...asked, set: { ...older.change.set, ...asked.set } } : asked;
      if (older && JSON.stringify(profileChangeSchema.parse(older.change)) === JSON.stringify(profileChangeSchema.parse(change))) return { waiting: true as const };
      const { title, text } = await this.describe(tx, brandId, change);
      if (older) await tx.actionCard.update({ where: { id: older.id }, data: { state: 'expired' } });
      await createAssistantCard(tx, brandId, 'fact_review', { title, body: { change, text } }, 'Đội ghi như thế này vào hồ sơ, đúng không bạn?', new Date(now.getTime() + this.config.CARD_TTL_HOURS * 3_600_000));
      return { waiting: false as const, text };
    });
  }

  /** What the card says; refuses a change the profile would refuse. */
  private async describe(tx: Tx, brandId: string, change: ProfileChange): Promise<{ title: string; text: string }> {
    if (change.type === 'story') {
      // A post waiting for a story reads it from its own card only.
      const asking = await tx.actionCard.findFirst({ where: { brandId, kind: 'question', state: 'pending', expiresAt: { gt: new Date() }, payload: { path: ['workflowRunId'], string_contains: '' } }, select: { id: true } });
      if (asking) throw ruleViolation('STORY_ASKED', 'Có một bài đang chờ câu chuyện ở thẻ riêng. Bạn kể vào thẻ đó để đội làm tiếp bài.');
      await this.checkStory(tx, brandId, change.text);
      return { title: 'Chuyện thật để làm bài', text: change.text };
    }
    if (change.type === 'address' || change.type === 'address_stop') return this.describeAddress(tx, brandId, change);
    const menu = await tx.menuItem.findMany({ where: { brandId }, select: { id: true, name: true, kind: true, priceVnd: true, note: true, archivedAt: true } });
    const now = change.id ? menu.find((row) => row.id === change.id && !row.archivedAt) : undefined;
    if (change.id && !now) throw notFound('Không tìm thấy mục này trong hồ sơ.');
    if (change.type === 'item_stop') return { title: 'Ngừng dùng trong hồ sơ', text: `${now!.name}. Đội sẽ không làm bài mới về mục này nữa.` };
    const { set } = change;
    await refuseHealthClaim(tx, brandId, set.name, set.note);
    if (set.name) this.checkName(menu, set.name, change.id ?? undefined);
    if (!now) {
      const kind = set.kind ?? 'dish';
      return { title: 'Thêm vào hồ sơ', text: [`${itemKindLabels[kind]}: ${set.name}`, ...(kind === 'topic' ? [] : [vnd(set.priceVnd ?? null)]), ...(set.note ? [set.note] : [])].join(' · ') };
    }
    const changes = [
      ...(set.name && set.name !== now.name ? [`tên mới «${set.name}»`] : []),
      ...(set.kind && set.kind !== now.kind ? [`${itemKindLabels[itemKindSchema.parse(now.kind)].toLowerCase()} → ${itemKindLabels[set.kind].toLowerCase()}`] : []),
      ...(set.priceVnd !== undefined && set.priceVnd !== now.priceVnd ? [`giá ${vnd(now.priceVnd)} → ${vnd(set.priceVnd)}`] : []),
      ...(set.note !== undefined && set.note !== now.note ? [`ghi chú «${set.note}»${now.note ? ` thay cho «${now.note}»` : ''}`] : []),
    ];
    if (!changes.length) throw ruleViolation('NO_CHANGE', `Hồ sơ đang ghi «${now.name}» đúng như vậy rồi.`);
    return { title: 'Sửa trong hồ sơ', text: `${now.name}: ${changes.join('; ')}` };
  }

  private async describeAddress(tx: Tx, brandId: string, change: Extract<ProfileChange, { type: 'address' | 'address_stop' }>): Promise<{ title: string; text: string }> {
    const branches = await tx.branch.findMany({ where: { brandId, archivedAt: null }, select: { id: true, name: true, address: true, areaCode: true } });
    const now = branches.find((row) => row.id === change.id);
    if (change.id && !now) throw notFound('Không tìm thấy địa chỉ này trong hồ sơ.');
    if (change.type === 'address_stop') return { title: 'Ngừng dùng địa chỉ', text: `${now!.address}. Bài mới sẽ không nhắc địa chỉ này nữa.` };
    const { areas } = (await this.settings.get(tx)).meta;
    const area = (code?: string) => areas.find((row) => row.id === code)?.label ?? 'chưa rõ khu vực';
    const { set } = change;
    if (set.address && branches.some((row) => row.id !== change.id && foldName(row.address) === foldName(set.address!))) throw ruleViolation('ADDRESS_EXISTS', 'Hồ sơ đã có địa chỉ này.');
    if (!now) return { title: 'Thêm địa chỉ', text: [...(set.name ? [set.name] : []), set.address, area(set.areaCode)].join(' · ') };
    const changes = [
      ...(set.address && set.address !== now.address ? [`${now.address} → ${set.address}`] : []),
      ...(set.name && set.name !== now.name ? [`tên «${now.name}» → «${set.name}»`] : []),
      ...(set.areaCode && set.areaCode !== now.areaCode ? [`khu vực ${area(now.areaCode)} → ${area(set.areaCode)}`] : []),
    ];
    if (!changes.length) throw ruleViolation('NO_CHANGE', 'Hồ sơ đang ghi địa chỉ đúng như vậy rồi.');
    return { title: 'Sửa địa chỉ', text: set.address && set.address !== now.address ? changes.join('; ') : `${now.address}: ${changes.join('; ')}` };
  }

  /** The owner said yes on the card. Returns what to say back. Callers hold the brand lock. */
  async applyChange(tx: Tx, brandId: string, change: ProfileChange, userId: string): Promise<string> {
    if (change.type === 'story') {
      await this.addStory(tx, brandId, change.text, userId);
      return 'Đội đã lưu câu chuyện vào hồ sơ để dùng khi làm bài.';
    }
    if (change.type === 'item_stop') {
      await this.stopDish(tx, brandId, change.id);
      return 'Đội đã ghi vào hồ sơ và không làm bài mới về mục này nữa.';
    }
    if (change.type === 'address_stop') {
      await this.stopAddress(tx, brandId, change.id);
      return 'Đội đã ghi vào hồ sơ. Bài mới sẽ không nhắc địa chỉ này nữa.';
    }
    if (change.type === 'address') {
      const [now, brand] = await Promise.all([
        change.id ? tx.branch.findFirst({ where: { id: change.id, brandId, archivedAt: null } }) : null,
        tx.brand.findUniqueOrThrow({ where: { id: brandId }, select: { name: true } }),
      ]);
      if (change.id && !now) throw notFound('Địa chỉ này không còn trong hồ sơ nên chưa sửa được.');
      const base = now ? { name: now.name, address: now.address, areaCode: now.areaCode } : { name: brand.name };
      await this.putAddress(tx, brandId, profileAddressInputSchema.parse({ ...base, ...change.set }), now?.id);
      const open = now ? await tx.content.count({ where: { brandId, status: 'review', planItem: { idea: { branchId: now.id } } } }) : 0;
      return open ? `Đội đã sửa địa chỉ trong hồ sơ. Có ${open} bài đang chờ duyệt viết theo địa chỉ cũ, bạn bấm "Yêu cầu sửa" trên thẻ của bài nếu cần đổi.` : 'Đội đã ghi địa chỉ vào hồ sơ. Từ bài sau đội làm theo địa chỉ này.';
    }
    const now = change.id ? await tx.menuItem.findFirst({ where: { id: change.id, brandId, archivedAt: null } }) : null;
    if (change.id && !now) throw notFound('Mục này không còn trong hồ sơ nên chưa sửa được.');
    const { channelType, industry } = await tx.brand.findUniqueOrThrow({ where: { id: brandId }, select: { channelType: true, industry: true } });
    const base = now ? { name: now.name, kind: itemKindSchema.parse(now.kind), priceVnd: now.priceVnd, note: now.note } : { kind: usualItemKind(channelType, industry) };
    await this.putDish(tx, brandId, profileDishInputSchema.parse({ ...base, ...change.set }), now?.id);
    // A post already delivered keeps the facts it was written with; the owner is the one who can have it changed.
    const open = now ? await tx.content.findMany({ where: { brandId, status: 'review', planItem: { idea: { menuItemId: now.id } } }, select: { planItem: { select: { topic: true } } }, take: 3 }) : [];
    return open.length
      ? `Đội đã sửa trong hồ sơ. Bài đang chờ duyệt (${open.map((row) => `«${row.planItem.topic}»`).join(', ')}) viết theo thông tin cũ, bạn bấm "Yêu cầu sửa" trên thẻ của bài nếu cần đổi.`
      : 'Đội đã ghi vào hồ sơ. Từ bài sau đội làm theo thông tin này.';
  }

  restoreDish(brandId: string, id: string, user: SessionUser) {
    return this.change(brandId, user, async (tx) => {
      if (!(await tx.menuItem.updateMany({ where: { id, brandId }, data: { archivedAt: null } })).count) throw notFound('Không tìm thấy mục này trong hồ sơ.');
    });
  }

  saveAddress(brandId: string, input: ProfileAddressInput, user: SessionUser, id?: string) {
    return this.change(brandId, user, (tx) => this.putAddress(tx, brandId, input, id));
  }

  private async putAddress(tx: Tx, brandId: string, input: ProfileAddressInput, id?: string) {
    const { meta } = await this.settings.get(tx);
    if (!meta.areas.some((area) => area.id === input.areaCode)) throw ruleViolation('UNKNOWN_AREA', 'Chọn lại khu vực.');
    if (!id) { await tx.branch.create({ data: { brandId, ...input } }); return; }
    const saved = await tx.branch.updateMany({ where: { id, brandId, archivedAt: null }, data: input });
    if (!saved.count) throw notFound('Không tìm thấy địa chỉ.');
  }

  removeAddress(brandId: string, id: string, user: SessionUser) {
    return this.change(brandId, user, (tx) => this.stopAddress(tx, brandId, id));
  }

  private async stopAddress(tx: Tx, brandId: string, id: string) {
    const branch = await tx.branch.findFirst({ where: { id, brandId }, select: { archivedAt: true, _count: { select: { contentIdeas: true, campaigns: true } } } });
    if (!branch) throw notFound('Không tìm thấy địa chỉ.');
    if (!branch._count.contentIdeas && !branch._count.campaigns) await tx.branch.delete({ where: { id } });
    else if (!branch.archivedAt) await tx.branch.update({ where: { id }, data: { archivedAt: new Date() } });
  }

  restoreAddress(brandId: string, id: string, user: SessionUser) {
    return this.change(brandId, user, async (tx) => {
      if (!(await tx.branch.updateMany({ where: { id, brandId }, data: { archivedAt: null } })).count) throw notFound('Không tìm thấy địa chỉ.');
    });
  }

  /** Same rules as the story card: scripts quote stories word for word, so a price or contact in one would fail every post. */
  private async checkStory(tx: Tx, brandId: string, text: string) {
    if (hasContactOrPrice(text)) throw new ApiError(400, 'INVALID_INPUT', 'Bạn chỉ cần kể chuyện, không ghi giá, số điện thoại hay địa chỉ. Mình sẽ tự thêm thông tin đúng từ hồ sơ.');
    const banned = bannedPhraseIn(text, (await this.knowledge.resolveFor(tx, brandId, videoStream)).bannedPhrases);
    if (banned) throw new ApiError(400, 'INVALID_INPUT', `Bạn kể lại giúp mình, tránh cụm «${banned}» vì ${bannedReason(banned)}.`);
  }

  private async addStory(tx: Tx, brandId: string, text: string, userId: string) {
    await this.checkStory(tx, brandId, text);
    await tx.brandMaterial.create({ data: { brandId, key: `story.${randomUUID()}`, text, confirmedById: userId } });
  }

  saveStory(brandId: string, { text }: ProfileStoryInput, user: SessionUser, id?: string) {
    return this.change(brandId, user, async (tx) => {
      if (!id) { await this.addStory(tx, brandId, text, user.id); return; }
      await this.checkStory(tx, brandId, text);
      const saved = await tx.brandMaterial.updateMany({ where: { id, brandId }, data: { text, confirmedById: user.id } });
      if (!saved.count) throw notFound('Không tìm thấy câu chuyện.');
    });
  }

  saveAnswer(brandId: string, field: BrandField, input: ProfileAnswerInput, user: SessionUser) {
    return this.change(brandId, user, (tx) => this.answers.save(tx, brandId, field, input.text, input.seenId, user.id));
  }

  settleProposal(brandId: string, id: string, right: boolean, user: SessionUser) {
    return this.change(brandId, user, (tx) => this.answers.settle(tx, brandId, id, right, user.id));
  }

  saveVoice(brandId: string, input: ProfileVoiceInput, user: SessionUser) {
    return this.change(brandId, user, (tx) => this.knowledge.saveBrandVoice(tx, brandId, input.payload, input.version, user.id));
  }

  removeStory(brandId: string, id: string, user: SessionUser) {
    return this.change(brandId, user, async (tx) => {
      if (!(await tx.brandMaterial.deleteMany({ where: { id, brandId } })).count) throw notFound('Không tìm thấy câu chuyện.');
    });
  }
}

const uuid = new ZodBody(z.uuid());
const dishBody = new ZodBody(profileDishInputSchema);
const addressBody = new ZodBody(profileAddressInputSchema);
const storyBody = new ZodBody(profileStoryInputSchema);

@Roles('brand_owner', 'brand_member', 'ops', 'admin')
@Controller('brands/:id/profile')
export class BrandProfileController {
  constructor(private readonly profile: BrandProfileService) {}

  @Get()
  get(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.profile.get(id, request.session.user);
  }

  @Put()
  saveBasics(@Param('id', uuid) id: string, @Body(new ZodBody(profileBasicsInputSchema)) body: ProfileBasicsInput, @Req() request: AuthenticatedRequest) {
    return this.profile.saveBasics(id, body, request.session.user);
  }

  @Post('dishes')
  addDish(@Param('id', uuid) id: string, @Body(dishBody) body: ProfileDishInput, @Req() request: AuthenticatedRequest) {
    return this.profile.saveDish(id, body, request.session.user);
  }

  @Post('links')
  readLinks(@Param('id', uuid) id: string, @Body(new ZodBody(linksInputSchema)) body: LinksInput, @Req() request: AuthenticatedRequest) {
    return this.profile.readLinks(id, body, request.session.user);
  }

  @Post('main-item')
  addMainItem(@Param('id', uuid) id: string, @Body(dishBody) body: ProfileDishInput, @Req() request: AuthenticatedRequest) {
    return this.profile.saveMainItem(id, body, request.session.user);
  }

  @Put('dishes/:itemId')
  editDish(@Param('id', uuid) id: string, @Param('itemId', uuid) itemId: string, @Body(dishBody) body: ProfileDishInput, @Req() request: AuthenticatedRequest) {
    return this.profile.saveDish(id, body, request.session.user, itemId);
  }

  @Delete('dishes/:itemId')
  removeDish(@Param('id', uuid) id: string, @Param('itemId', uuid) itemId: string, @Req() request: AuthenticatedRequest) {
    return this.profile.removeDish(id, itemId, request.session.user);
  }

  @Post('dishes/:itemId/restore')
  @HttpCode(200)
  restoreDish(@Param('id', uuid) id: string, @Param('itemId', uuid) itemId: string, @Req() request: AuthenticatedRequest) {
    return this.profile.restoreDish(id, itemId, request.session.user);
  }

  @Post('addresses')
  addAddress(@Param('id', uuid) id: string, @Body(addressBody) body: ProfileAddressInput, @Req() request: AuthenticatedRequest) {
    return this.profile.saveAddress(id, body, request.session.user);
  }

  @Put('addresses/:itemId')
  editAddress(@Param('id', uuid) id: string, @Param('itemId', uuid) itemId: string, @Body(addressBody) body: ProfileAddressInput, @Req() request: AuthenticatedRequest) {
    return this.profile.saveAddress(id, body, request.session.user, itemId);
  }

  @Delete('addresses/:itemId')
  removeAddress(@Param('id', uuid) id: string, @Param('itemId', uuid) itemId: string, @Req() request: AuthenticatedRequest) {
    return this.profile.removeAddress(id, itemId, request.session.user);
  }

  @Post('addresses/:itemId/restore')
  @HttpCode(200)
  restoreAddress(@Param('id', uuid) id: string, @Param('itemId', uuid) itemId: string, @Req() request: AuthenticatedRequest) {
    return this.profile.restoreAddress(id, itemId, request.session.user);
  }

  @Put('answers/:field')
  saveAnswer(@Param('id', uuid) id: string, @Param('field', new ZodBody(brandFieldSchema)) field: BrandField, @Body(new ZodBody(profileAnswerInputSchema)) body: ProfileAnswerInput, @Req() request: AuthenticatedRequest) {
    return this.profile.saveAnswer(id, field, body, request.session.user);
  }

  @Post('proposals/:itemId/confirm')
  @HttpCode(200)
  confirm(@Param('id', uuid) id: string, @Param('itemId', uuid) itemId: string, @Req() request: AuthenticatedRequest) {
    return this.profile.settleProposal(id, itemId, true, request.session.user);
  }

  @Post('proposals/:itemId/reject')
  @HttpCode(200)
  reject(@Param('id', uuid) id: string, @Param('itemId', uuid) itemId: string, @Req() request: AuthenticatedRequest) {
    return this.profile.settleProposal(id, itemId, false, request.session.user);
  }

  @Put('voice')
  saveVoice(@Param('id', uuid) id: string, @Body(new ZodBody(profileVoiceInputSchema)) body: ProfileVoiceInput, @Req() request: AuthenticatedRequest) {
    return this.profile.saveVoice(id, body, request.session.user);
  }

  @Post('stories')
  addStory(@Param('id', uuid) id: string, @Body(storyBody) body: ProfileStoryInput, @Req() request: AuthenticatedRequest) {
    return this.profile.saveStory(id, body, request.session.user);
  }

  @Put('stories/:itemId')
  editStory(@Param('id', uuid) id: string, @Param('itemId', uuid) itemId: string, @Body(storyBody) body: ProfileStoryInput, @Req() request: AuthenticatedRequest) {
    return this.profile.saveStory(id, body, request.session.user, itemId);
  }

  @Delete('stories/:itemId')
  removeStory(@Param('id', uuid) id: string, @Param('itemId', uuid) itemId: string, @Req() request: AuthenticatedRequest) {
    return this.profile.removeStory(id, itemId, request.session.user);
  }
}
