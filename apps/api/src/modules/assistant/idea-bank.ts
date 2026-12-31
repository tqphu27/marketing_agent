import { Injectable } from '@nestjs/common';
import { ideaAngles, ideaAngleSchema, ideaBankItemSchema, ideaSuggestionSchema, itemKindLabels, itemKindSchema, type IdeaAngle, type IdeaBankChange, type IdeaSuggestion, type ItemKind, type Pillar } from '@campaign/shared';
import type { Prisma } from '@prisma/client';
import { Database } from '../../core/database';
import { notFound } from '../../core/domain-error';
import { confirmedResearch, liveFindings } from '../knowledge/brand-researcher';
import { IdeaSuggester, type BrandHistory, type PickedIdea, type PickOptions } from '../knowledge/idea-suggester';
import { KnowledgeService, videoStream, type ResolvedKnowledge } from '../knowledge/knowledge.service';
import { pillarsOf } from '../knowledge/strategy';
import { shopClaimIn } from '../knowledge/shop-claims';
import { bannedPhraseIn, droppedItem, refusalOf, hasContactOrPrice } from '../knowledge/text-rules';
import { lockBrand } from './credit-balance';
import { dishInSentence, pillarIdea, templateIdeas, underPillar, unnamedItem } from './idea-templates';
import { vnDate } from './week';

type Tx = Prisma.TransactionClient;
/** `id` is null for a dish typed in the form and not saved yet. */
type Dish = { id: string | null; name: string; kind: ItemKind; note: string | null };
/** Posts of the pillars before this many are history, and no longer weigh on the shares. */
const pillarPostsBack = 20;
const folded = (text: string) => text.trim().toLocaleLowerCase('vi-VN');

/** Ready to become a post: everything it names is still in the profile. */
export type ReadyIdea = IdeaSuggestion & { id: string; menuItemId: string; angle: IdeaAngle | null; materialKey: string | null; kept: boolean; pillar?: string | null; useUntil?: string | null };
/** The confirmed pillars, and which of them the latest posts belonged to. */
export type PillarMix = { pillars: Pillar[]; past: string[] };

/**
 * Ideas for a brand (plan 10.14): what the team reads before picking, the picks themselves (by the model, else by rule),
 * and the bank they are kept in until a week is drafted.
 */
@Injectable()
export class IdeaBank {
  constructor(private readonly database: Database, private readonly knowledge: KnowledgeService, private readonly suggester: IdeaSuggester) {}

  /** What a pick reads: the brand, what it can post about, its past posts newest first, and the stories it told. */
  async read(brandId: string, options: { menuItemId?: string; newDish?: Omit<Dish, 'id'> } = {}) {
    const [brand, menu, posts, materials, knowledge, used, research] = await Promise.all([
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
      this.database.ideaBankItem.findMany({ where: { brandId, status: 'used', pillar: { not: null } }, select: { ideaId: true, pillar: true } }),
      confirmedResearch(this.database, brandId),
    ]);
    const dishes = (options.newDish ? [{ id: null, ...options.newDish }] : menu).map((row): Dish => ({ ...row, kind: itemKindSchema.parse(row.kind) }));
    const toldFor = new Map(posts.map((row) => [row.materialKey, row.menuItem.name]));
    const stories = materials.filter((row) => usable(row.text, knowledge)).slice(0, 20).map((row) => ({ ...row, dish: toldFor.get(row.key) ?? null, used: toldFor.has(row.key) }));
    const pillarOf = new Map(used.map((row) => [row.ideaId, row.pillar]));
    const pillars = pillarsOf(knowledge.strategy);
    const past = posts.filter((row) => row.planItem?.status !== 'cancelled').flatMap((row) => pillars.find(({ name }) => name === pillarOf.get(row.id))?.name ?? []).slice(0, pillarPostsBack);
    return { brand, dishes, posts, stories, knowledge, research, mix: { pillars, past } satisfies PillarMix };
  }

  /** The model's picks, best first; null when no model is set for this or it failed. `waiting`: ideas already in the bank. */
  async suggest(known: Known, options: PickOptions & { waitMs?: number } = {}) {
    return this.suggester.pick(this.history(known), known.knowledge, options);
  }

  byApp(brandId: string) {
    return this.suggester.byApp(brandId);
  }

  /** The same question, for an outside app to answer. */
  request(known: Known, options: PickOptions) {
    return this.suggester.request(this.history(known), known.knowledge, options);
  }

  private history(known: Known): BrandHistory {
    return {
      brand: known.brand, stories: known.stories, research: known.research,
      dishes: known.dishes.map((row) => `${row.name}${row.kind === 'dish' ? '' : ` (${itemKindLabels[row.kind].toLowerCase()})`}${row.note ? `: ${row.note}` : ''}`),
      posts: known.posts.slice(0, 30).map((row) => ({
        topic: row.topic, dish: row.menuItem.name, day: vnDate(row.scheduledAt), views: row.planItem?.content?.metrics[0]?.views ?? null, cancelled: row.planItem?.status === 'cancelled',
      })),
    };
  }

  /** Picks by rule: a dish never posted, else the one posted longest ago; for each, the angle the brand used least first. */
  byRule(known: Known): PickedIdea[] {
    const { brand, dishes, posts } = known;
    const uses = new Map<string, number>();
    for (const row of posts) {
      const kind = itemKindSchema.parse(row.menuItem.kind);
      const angle = namesOf(row.menuItem.name, kind).flatMap((name) => templateIdeas(name, kind, brand.channelType)).find((idea) => folded(idea.topic) === folded(row.topic))?.angle;
      if (angle) uses.set(angle, (uses.get(angle) ?? 0) + 1);
    }
    return restedFirst(known).flatMap((dish) => {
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

  /** Rule picks for one pillar: its own angles first, then the general ideas under its name. Each pillar starts at another dish. */
  byRuleForPillar(known: Known, pillar: Pillar): PickedIdea[] {
    const { brand, dishes, mix } = known;
    const order = restedFirst(known);
    const from = mix.pillars.indexOf(pillar);
    const turns = <T>(rows: T[], make: (row: T, name: string, kind: ItemKind) => IdeaSuggestion & { angle?: IdeaAngle }): PickedIdea[] => order.flatMap((_, turn) => rows.map((row, index) => {
      const dish = order[(from + index + turn) % order.length];
      const { name, kind } = dishes[dish];
      const said = namesOf(name, kind).find((text) => usable(text, known.knowledge)) ?? unnamedItem[kind];
      return { angle: null, ...make(row, said, kind), dish, story: null, pillar: pillar.name };
    }));
    const ideas = [
      ...turns(pillar.angles, (angle, name, kind) => pillarIdea(angle, name, kind, brand.channelType)),
      ...turns(ideaAngles.map((_, index) => index), (index, name, kind) => underPillar(pillar, templateIdeas(name, kind, brand.channelType)[index])),
    ];
    return this.allowed(known, ideas.filter((idea) => ideaSuggestionSchema.safeParse(idea).success)).fresh;
  }

  /**
   * One post for a brand with confirmed pillars, picked as a week's are: from `picked`, the bank and the rules, the
   * pillar furthest behind its share first. `picked`: what a model just gave; an outside app's ideas wait in the bank.
   */
  async nextByPillar(known: Known, picked: PickedIdea[], from: string): Promise<ReadyIdea | null> {
    const { mix, brand, dishes, knowledge, stories } = known;
    const due = mix.pillars.find((row) => row.name === pillarTurns(mix, 1)[0]);
    if (!due) return null;
    // A dish typed just now is not on file, so nothing in the bank is about it.
    if (!dishes[0]?.id) {
      const idea = [...this.allowed(known, picked).fresh.filter((row) => row.pillar === due.name), ...this.byRuleForPillar(known, due)][0];
      return idea ? {
        id: '', menuItemId: '', topic: idea.topic, keyMessage: idea.keyMessage, angle: idea.angle, kept: false, pillar: due.name,
        materialKey: idea.story === null ? null : stories[idea.story].key,
      } : null;
    }
    return this.database.$transaction(async (tx) => {
      await lockBrand(tx, brand.id);
      await this.keep(tx, brand.id, known, this.allowed(known, picked).fresh);
      const ready = async () => (await this.ready(tx, brand.id, knowledge, from)).filter((idea) => dishes.some((dish) => dish.id === idea.menuItemId));
      let ideas = await ready();
      if (!ideas.some((idea) => idea.pillar === due.name)) {
        await this.keep(tx, brand.id, known, this.byRuleForPillar(known, due), 1);
        ideas = await ready();
      }
      return pickWeek(ideas, 1, mix)[0] ?? null;
    });
  }

  /** Those whose words may be published, with topics already used for a post put last. */
  allowed(known: Known, ideas: PickedIdea[], dropped?: string[]) {
    const taken = new Set(known.posts.map((row) => folded(row.topic)));
    // Nor how the shop works when nothing it told says so: what was found on the web is about others.
    const told = [...(known.knowledge.answers ?? []), ...(known.knowledge.memory ?? []), ...known.stories].map((row) => row.text).concat(known.dishes.flatMap((dish) => [dish.name, dish.note ?? '']));
    const fine = ideas.filter((idea) => {
      const bad = [idea.topic, idea.keyMessage].map((text) => {
        const said = shopClaimIn(text, told, known.brand.name);
        return refusalOf(text, known.knowledge.bannedPhrases) ?? (said ? `nói cách quán làm mà chưa ai kể: «${said}»` : null);
      }).find(Boolean) ?? null;
      const why = bad ?? (taken.has(folded(idea.topic)) ? 'đã có bài với chủ đề này' : null);
      if (why) dropped?.push(droppedItem(idea.topic, why));
      return !bad;
    });
    return { fresh: fine.filter((idea) => !taken.has(folded(idea.topic))), repeated: fine.filter((idea) => taken.has(folded(idea.topic))) };
  }

  /** Keeps ideas that are not in the bank yet, in any state: one the owner dropped does not come back. */
  async keep(tx: Tx, brandId: string, known: Known, ideas: PickedIdea[], limit = Infinity) {
    const have = new Set((await tx.ideaBankItem.findMany({ where: { brandId }, select: { topic: true } })).map((row) => folded(row.topic)));
    // What an idea says it rests on has to be confirmed and in date now, not only when it was asked for.
    const live = ideas.some((idea) => idea.researchIds?.length) ? await liveFindings(tx, brandId) : new Map();
    const start = Date.now();
    const rows = ideas.flatMap((idea, index) => {
      const menuItemId = known.dishes[idea.dish].id;
      if (!menuItemId || have.has(folded(idea.topic))) return [];
      have.add(folded(idea.topic));
      // Their order is their rank, so the times differ.
      return [{ brandId, menuItemId, topic: idea.topic, keyMessage: idea.keyMessage, angle: idea.angle, pillar: idea.pillar ?? null, useUntil: idea.useUntil ? dateOf(idea.useUntil) : null, occasion: idea.occasion ?? null, researchIds: (idea.researchIds ?? []).filter((id) => live.has(id)), materialKey: idea.story === null ? null : known.stories[idea.story].key, createdAt: new Date(start + index) }];
    });
    // A dish deleted from the profile meanwhile takes its ideas with it.
    const alive = new Set((await tx.menuItem.findMany({ where: { brandId, archivedAt: null }, select: { id: true } })).map((row) => row.id));
    const saved = rows.filter((row) => alive.has(row.menuItemId)).slice(0, limit);
    await tx.ideaBankItem.createMany({ data: saved });
    return saved.map((row) => folded(row.topic));
  }

  /**
   * What a post on `from` or later can use: still in the profile, still allowed, not already a post, its occasion not
   * over. Kept ones first, then those for an occasion by how soon it ends, then oldest first.
   */
  async ready(tx: Tx, brandId: string, knowledge: ResolvedKnowledge, from = vnDate(new Date())): Promise<ReadyIdea[]> {
    const [rows, posts, materials] = await Promise.all([
      tx.ideaBankItem.findMany({ where: { brandId, status: { in: ['new', 'kept'] }, menuItem: { archivedAt: null }, ...stillFits(from) }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
      tx.contentIdea.findMany({ where: { brandId }, select: { topic: true } }),
      tx.brandMaterial.findMany({ where: { brandId }, select: { key: true, text: true } }),
    ]);
    const taken = new Set(posts.map((row) => folded(row.topic)));
    const told = new Set(materials.filter((row) => usable(row.text, knowledge)).map((row) => row.key));
    return rows.filter((row) => !taken.has(folded(row.topic)) && usable(row.topic, knowledge) && usable(row.keyMessage, knowledge))
      .map((row) => ({
        id: row.id, menuItemId: row.menuItemId, topic: row.topic, keyMessage: row.keyMessage, angle: ideaAngleSchema.safeParse(row.angle).data ?? null,
        materialKey: row.materialKey && told.has(row.materialKey) ? row.materialKey : null, kept: row.status === 'kept', pillar: row.pillar,
        useUntil: row.useUntil?.toISOString().slice(0, 10) ?? null,
      }))
      .sort((a, b) => Number(b.kept) - Number(a.kept) || (a.useUntil ?? '9999').localeCompare(b.useUntil ?? '9999'));
  }

  async list(brandId: string) {
    const rows = await this.database.ideaBankItem.findMany({
      where: { brandId, status: { in: ['new', 'kept'] }, menuItem: { archivedAt: null }, ...stillFits(vnDate(new Date())) }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 60, include: { menuItem: { select: { name: true } } },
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

const dateOf = (day: string) => new Date(`${day}T00:00:00Z`);
const stillFits = (day: string) => ({ OR: [{ useUntil: null }, { useUntil: { gte: dateOf(day) } }] });
export type Known = Awaited<ReturnType<IdeaBank['read']>>;

const usable = (text: string, knowledge: ResolvedKnowledge) => !hasContactOrPrice(text) && !bannedPhraseIn(text, knowledge.bannedPhrases);
/** A dish whose own name holds a price ("Combo 99k") is called "món này": a post's topic may not carry one. */
const namesOf = (name: string, kind: ItemKind) => [dishInSentence(name), unnamedItem[kind]];
/** Posts come newest first, so a later position means longer ago; Infinity is a dish never posted. */
export const restOf = (known: Known, menuItemId: string | null) => { const at = known.posts.findIndex((row) => row.menuItemId === menuItemId); return at < 0 ? Infinity : at; };

/** Positions of the dishes, the one posted longest ago (or never) first. */
function restedFirst(known: Known) {
  const rest = known.dishes.map((dish) => restOf(known, dish.id));
  return known.dishes.map((_, index) => index).sort((a, b) => (rest[a] === rest[b] ? a - b : rest[b] > rest[a] ? 1 : -1));
}

/** Pillar names, the one furthest behind its share first. Past posts count, so one post a week still goes round them all. */
function behindFirst({ pillars, past }: PillarMix): string[] {
  const behind = pillars.map((row) => ({ name: row.name, by: row.percent * (past.length + 1) - 100 * past.filter((name) => name === row.name).length }));
  return behind.sort((a, b) => b.by - a.by).map((row) => row.name);
}

/** The pillars of the next `count` posts, by the confirmed shares. */
export function pillarTurns(mix: PillarMix, count: number): string[] {
  const turns: string[] = [];
  while (mix.pillars.length && turns.length < count) turns.push(behindFirst({ ...mix, past: [...mix.past, ...turns] })[0]);
  return turns;
}

/**
 * A week's posts from what is ready: each next one is of the pillar furthest behind its share, and in it the idea that
 * repeats least of what the week already has (subject, angle, story). The owner's kept ideas go before all others.
 */
export function pickWeek(ready: ReadyIdea[], count: number, mix: PillarMix = { pillars: [], past: [] }): ReadyIdea[] {
  const left = [...ready];
  const week: ReadyIdea[] = [];
  const known = new Set(mix.pillars.map((row) => row.name));
  let order: string[] = [];
  const turn = (idea: ReadyIdea) => { const at = order.indexOf(idea.pillar ?? ''); return at < 0 ? order.length : at; };
  const repeats = (idea: ReadyIdea) => (idea.kept ? -10_000 : 0) + 100 * turn(idea)
    + 3 * week.filter((row) => row.menuItemId === idea.menuItemId).length
    + 2 * week.filter((row) => idea.angle !== null && row.angle === idea.angle).length
    + 4 * week.filter((row) => idea.materialKey !== null && row.materialKey === idea.materialKey).length;
  while (week.length < count && left.length) {
    order = behindFirst({ ...mix, past: [...mix.past, ...week.flatMap((row) => (row.pillar && known.has(row.pillar) ? row.pillar : []))] });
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

/**
 * A day for each idea of the week, spread out as above. One about an occasion goes no later than the occasion's end: those
 * take the earlier days when they must, and one with no free day in time is left in the bank.
 */
export function placeWeek<T extends { useUntil?: string | null }>(week: T[], free: string[]): { idea: T; day: string }[] {
  const days = spread(free, week.length);
  const late = (idea: T, day: string) => Boolean(idea.useUntil && idea.useUntil < day);
  if (!week.some((idea, index) => late(idea, days[index]))) return week.map((idea, index) => ({ idea, day: days[index] }));
  const order = [...week].sort((a, b) => (a.useUntil ?? '9999').localeCompare(b.useUntil ?? '9999'));
  const used = new Set(days.filter((day, index) => !late(order[index], day)));
  return order.flatMap((idea, index) => {
    if (!late(idea, days[index])) return [{ idea, day: days[index] }];
    const day = free.filter((item) => !used.has(item) && !late(idea, item)).at(-1);
    if (!day) return [];
    used.add(day);
    return [{ idea, day }];
  }).sort((a, b) => a.day.localeCompare(b.day));
}
