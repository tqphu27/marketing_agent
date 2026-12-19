import { Injectable } from '@nestjs/common';
import { ideaAngleSchema, ideaBankItemSchema, itemKindLabels, itemKindSchema, type IdeaAngle, type IdeaBankChange, type IdeaSuggestion, type ItemKind } from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { Database } from '../../core/database';
import { notFound } from '../../core/domain-error';
import { IdeaSuggester, type PickedIdea } from '../knowledge/idea-suggester';
import { KnowledgeService, videoStream, type ResolvedKnowledge } from '../knowledge/knowledge.service';
import { bannedPhraseIn, hasContactOrPrice } from '../knowledge/text-rules';
import { lockBrand } from './credit-balance';
import { dishInSentence, templateIdeas, unnamedItem } from './idea-templates';
import { vnDate } from './week';

type Tx = Prisma.TransactionClient;
/** `id` is null for a dish typed in the form and not saved yet. */
type Dish = { id: string | null; name: string; kind: ItemKind; note: string | null };
const folded = (text: string) => text.trim().toLocaleLowerCase('vi-VN');

/** Ready to become a post: everything it names is still in the profile. */
export type ReadyIdea = IdeaSuggestion & { id: string; menuItemId: string; angle: IdeaAngle | null; materialKey: string | null; kept: boolean };

/**
 * Ideas for a brand (plan 10.14): what the team reads before picking, the picks themselves (by the model, else by rule),
 * and the bank they are kept in until a week is drafted.
 */
@Injectable()
export class IdeaBank {
  constructor(private readonly database: Database, private readonly knowledge: KnowledgeService, private readonly suggester: IdeaSuggester) {}

  /** What a pick reads: the brand, what it can post about, its past posts newest first, and the stories it told. */
  async read(brandId: string, options: { menuItemId?: string; newDish?: Omit<Dish, 'id'> } = {}) {
    const [brand, menu, posts, materials, knowledge] = await Promise.all([
      this.database.brand.findUniqueOrThrow({ where: { id: brandId }, select: { id: true, name: true, channelType: true, industry: true } }),
      this.database.menuItem.findMany({ where: { brandId, archivedAt: null, id: options.menuItemId }, orderBy: { name: 'asc' }, take: 200, select: { id: true, name: true, kind: true, note: true } }),
      this.database.contentIdea.findMany({
        where: { brandId }, orderBy: [{ scheduledAt: 'desc' }, { id: 'asc' }],
        select: {
          id: true, topic: true, scheduledAt: true, menuItemId: true, branchId: true, materialKey: true, menuItem: { select: { name: true, kind: true } },
          planItem: { select: { status: true, content: { select: { metrics: { orderBy: { checkpointHours: 'desc' }, take: 1, select: { views: true } } } } } },
        },
      }),
      this.database.brandMaterial.findMany({ where: { brandId }, orderBy: { key: 'asc' }, take: 50, select: { key: true, text: true } }),
      this.knowledge.resolveFor(this.database, brandId, videoStream),
    ]);
    const dishes = (options.newDish ? [{ id: null, ...options.newDish }] : menu).map((row): Dish => ({ ...row, kind: itemKindSchema.parse(row.kind) }));
    const toldFor = new Map(posts.map((row) => [row.materialKey, row.menuItem.name]));
    const stories = materials.filter((row) => usable(row.text, knowledge)).slice(0, 20).map((row) => ({ ...row, dish: toldFor.get(row.key) ?? null, used: toldFor.has(row.key) }));
    return { brand, dishes, posts, stories, knowledge };
  }

  /** The model's picks, best first; null when no model is set for this or it failed. `waiting`: ideas already in the bank. */
  async suggest(known: Known, options: { count?: number; note?: string; waiting?: string[]; waitMs?: number } = {}) {
    return this.suggester.pick({
      brand: known.brand, stories: known.stories,
      dishes: known.dishes.map((row) => `${row.name}${row.kind === 'dish' ? '' : ` (${itemKindLabels[row.kind].toLowerCase()})`}${row.note ? `: ${row.note}` : ''}`),
      posts: known.posts.slice(0, 30).map((row) => ({
        topic: row.topic, dish: row.menuItem.name, day: vnDate(row.scheduledAt), views: row.planItem?.content?.metrics[0]?.views ?? null, cancelled: row.planItem?.status === 'cancelled',
      })),
    }, known.knowledge, options);
  }

  /** Picks by rule: a dish never posted, else the one posted longest ago; for each, the angle the brand used least first. */
  byRule(known: Known): PickedIdea[] {
    const { brand, dishes, posts } = known;
    const rest = (dish: Dish) => restOf(known, dish.id);
    const restedFirst = dishes.map((_, index) => index).sort((a, b) => { const [x, y] = [rest(dishes[a]), rest(dishes[b])]; return x === y ? a - b : y > x ? 1 : -1; });
    const uses = new Map<string, number>();
    for (const row of posts) {
      const kind = itemKindSchema.parse(row.menuItem.kind);
      const angle = namesOf(row.menuItem.name, kind).flatMap((name) => templateIdeas(name, kind, brand.channelType)).find((idea) => folded(idea.topic) === folded(row.topic))?.angle;
      if (angle) uses.set(angle, (uses.get(angle) ?? 0) + 1);
    }
    return restedFirst.flatMap((dish) => {
      return namesOf(dishes[dish].name, dishes[dish].kind).flatMap((name) => templateIdeas(name, dishes[dish].kind, brand.channelType)
        .map((idea) => ({ ...idea, dish, story: null })).sort((a, b) => (uses.get(a.angle) ?? 0) - (uses.get(b.angle) ?? 0)));
    });
  }

  /** Rule picks for a whole week: the dishes take turns, each with the next angle, so a small brand still gets variety. */
  byRuleForWeek(known: Known): PickedIdea[] {
    const byDish = new Map<number, PickedIdea[]>();
    for (const idea of this.allowed(known, this.byRule(known)).fresh) byDish.set(idea.dish, [...(byDish.get(idea.dish) ?? []), idea]);
    const picked: PickedIdea[] = [];
    while ([...byDish.values()].some((ideas) => ideas.length)) {
      [...byDish.values()].forEach((ideas) => {
        // The first one left whose angle was not just used; the list starts with the angles the brand used least.
        const recent = new Set(picked.slice(-5).map((idea) => idea.angle));
        const at = ideas.findIndex((idea) => !recent.has(idea.angle));
        if (ideas.length) picked.push(...ideas.splice(Math.max(0, at), 1));
      });
    }
    return picked;
  }

  /** Those whose words may be published, with topics already used for a post put last. */
  allowed(known: Known, ideas: PickedIdea[]) {
    const taken = new Set(known.posts.map((row) => folded(row.topic)));
    const fine = ideas.filter((idea) => usable(idea.topic, known.knowledge) && usable(idea.keyMessage, known.knowledge));
    return { fresh: fine.filter((idea) => !taken.has(folded(idea.topic))), repeated: fine.filter((idea) => taken.has(folded(idea.topic))) };
  }

  /** Keeps ideas that are not in the bank yet, in any state: one the owner dropped does not come back. */
  async keep(tx: Tx, brandId: string, known: Known, ideas: PickedIdea[], limit = Infinity) {
    const have = new Set((await tx.ideaBankItem.findMany({ where: { brandId }, select: { topic: true } })).map((row) => folded(row.topic)));
    const start = Date.now();
    const rows = ideas.flatMap((idea, index) => {
      const menuItemId = known.dishes[idea.dish].id;
      if (!menuItemId || have.has(folded(idea.topic))) return [];
      have.add(folded(idea.topic));
      // Their order is their rank, so the times differ.
      return [{ brandId, menuItemId, topic: idea.topic, keyMessage: idea.keyMessage, angle: idea.angle, materialKey: idea.story === null ? null : known.stories[idea.story].key, createdAt: new Date(start + index) }];
    });
    // A dish deleted from the profile meanwhile takes its ideas with it.
    const alive = new Set((await tx.menuItem.findMany({ where: { brandId, archivedAt: null }, select: { id: true } })).map((row) => row.id));
    const saved = rows.filter((row) => alive.has(row.menuItemId)).slice(0, limit);
    await tx.ideaBankItem.createMany({ data: saved });
    return saved.map((row) => folded(row.topic));
  }

  /** What can be used now: still in the profile, still allowed, not already a post. Kept ones first, then oldest first. */
  async ready(tx: Tx, brandId: string, knowledge: ResolvedKnowledge): Promise<ReadyIdea[]> {
    const [rows, posts, materials] = await Promise.all([
      tx.ideaBankItem.findMany({ where: { brandId, status: { in: ['new', 'kept'] }, menuItem: { archivedAt: null } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
      tx.contentIdea.findMany({ where: { brandId }, select: { topic: true } }),
      tx.brandMaterial.findMany({ where: { brandId }, select: { key: true, text: true } }),
    ]);
    const taken = new Set(posts.map((row) => folded(row.topic)));
    const told = new Set(materials.filter((row) => usable(row.text, knowledge)).map((row) => row.key));
    return rows.filter((row) => !taken.has(folded(row.topic)) && usable(row.topic, knowledge) && usable(row.keyMessage, knowledge))
      .map((row) => ({
        id: row.id, menuItemId: row.menuItemId, topic: row.topic, keyMessage: row.keyMessage, angle: ideaAngleSchema.safeParse(row.angle).data ?? null,
        materialKey: row.materialKey && told.has(row.materialKey) ? row.materialKey : null, kept: row.status === 'kept',
      }))
      .sort((a, b) => Number(b.kept) - Number(a.kept));
  }

  async list(brandId: string) {
    const rows = await this.database.ideaBankItem.findMany({
      where: { brandId, status: { in: ['new', 'kept'] }, menuItem: { archivedAt: null } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 60, include: { menuItem: { select: { name: true } } },
    });
    return rows.sort((a, b) => Number(b.status === 'kept') - Number(a.status === 'kept')).map((row) => ideaBankItemSchema.parse({
      id: row.id, topic: row.topic, keyMessage: row.keyMessage, about: row.menuItem.name, angle: ideaAngleSchema.safeParse(row.angle).data ?? null, hasStory: row.materialKey !== null, status: row.status,
    }));
  }

  change(brandId: string, id: string, { status }: IdeaBankChange) {
    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brandId);
      const changed = await tx.ideaBankItem.updateMany({ where: { id, brandId, status: { not: 'used' } }, data: { status } });
      if (!changed.count) throw notFound('Ý tưởng này đã được dùng hoặc không còn nữa.');
    });
  }
}

export type Known = Awaited<ReturnType<IdeaBank['read']>>;

const usable = (text: string, knowledge: ResolvedKnowledge) => !hasContactOrPrice(text) && !bannedPhraseIn(text, knowledge.bannedPhrases);
/** A dish whose own name holds a price ("Combo 99k") is called "món này": a post's topic may not carry one. */
const namesOf = (name: string, kind: ItemKind) => [dishInSentence(name), unnamedItem[kind]];
/** Posts come newest first, so a later position means longer ago; Infinity is a dish never posted. */
export const restOf = (known: Known, menuItemId: string | null) => { const at = known.posts.findIndex((row) => row.menuItemId === menuItemId); return at < 0 ? Infinity : at; };

/**
 * A week's posts from what is ready: each next one is the idea that repeats least of what the week already has (subject,
 * angle, story). The owner's kept ideas go before all others.
 */
export function pickWeek(ready: ReadyIdea[], count: number): ReadyIdea[] {
  const left = [...ready];
  const week: ReadyIdea[] = [];
  const repeats = (idea: ReadyIdea) => (idea.kept ? -100 : 0)
    + 3 * week.filter((row) => row.menuItemId === idea.menuItemId).length
    + 2 * week.filter((row) => idea.angle !== null && row.angle === idea.angle).length
    + 4 * week.filter((row) => idea.materialKey !== null && row.materialKey === idea.materialKey).length;
  while (week.length < count && left.length) {
    const best = left.reduce((found, idea) => (repeats(idea) < repeats(found) ? idea : found));
    left.splice(left.indexOf(best), 1);
    week.push(best);
  }
  return week;
}

/** Days for the posts, spread over the free ones: 3 posts over 7 free days fall on the 1st, 4th and 7th. */
export function spread(days: string[], count: number): string[] {
  if (count >= days.length) return days;
  if (count === 1) return [days[Math.floor((days.length - 1) / 2)]];
  return Array.from({ length: count }, (_, index) => days[Math.round((index * (days.length - 1)) / (count - 1))]);
}
