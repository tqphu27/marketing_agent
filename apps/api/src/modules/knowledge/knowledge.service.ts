import { Injectable } from '@nestjs/common';
import {
  evalRunSchema, knowledgeDetailSchema, knowledgeItemSchema, knowledgeReleaseSchema, knowledgeLevels, knowledgeListSchema, knowledgePayloadSchemas, knowledgeResolvedSchema,
  defaultOpenQuestion, defaultOpenTemplate, knowledgeSlots, knowledgeSourceSchema, requiredPlaceholdersIn, knowledgeUsedBy, knowledgeLevelLabels, placeholdersIn, questionSetPayloadSchema, rulePayloadSchema,
  factLimit, factTopicLabels, reactionLimit, type AskedSection, formulaTemplatePayloadSchema, personalFormulaKeys, storyTemplatePayloadSchema, voicePayloadSchema,
  type KnowledgeInput, type KnowledgeSectionPublish, type KnowledgeIssue, type KnowledgeLevel, type KnowledgeRef, type KnowledgeUpdate,
  profileQuestionPrefix, type BrandField, type QuestionSetPayload, type ScriptTemplatePayload, type VoicePayload,
} from '@campaign/shared';
import type { EvalRun, KnowledgeItem, Prisma } from '@prisma/client';
import { Database } from '../../core/database';
import { conflict, notFound } from '../../core/domain-error';
import { ApiError } from '../../core/http';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';
import { confirmedAnswers, type AnswerItem } from './brand-answers';
import { confirmedStrategy, type StrategyItem } from './strategy';
import { underHealthRule } from './health-claims';
import { bannedPhraseIn, bannedReason, hasContactOrPrice } from './text-rules';
import { neutralWording } from './neutral-wording';
import { closestFew, principlesFor, type GuidanceCandidate, type GuidanceItem } from './guidance';

type Db = Prisma.TransactionClient | Database;
/** Where knowledge is read from: a brand, or a sample post that stands in for one (no brand tier). */
type BrandScope = { id: string | null; industry: string; subIndustry: string | null; channelType: string };

/** The only line of work with jobs today; the story video steps read its knowledge. */
export const videoStream = 'short_video';

const rank: Record<KnowledgeLevel, number> = { system: 0, industry: 1, sub_industry: 2, brand: 3 };
export const scopeOf = (input: { level: KnowledgeLevel; scopeCode: string | null; brandId: string | null }) =>
  input.level === 'system' ? 'system' : input.level === 'brand' ? `brand:${input.brandId}` : `${input.level}:${input.scopeCode}`;
const scopesFor = (brand: BrandScope) => [
  'system', `industry:${brand.industry}`, ...(brand.subIndustry ? [`sub_industry:${brand.subIndustry}`] : []), ...(brand.id ? [`brand:${brand.id}`] : []),
];
const refOf = (item: KnowledgeItem): KnowledgeRef => ({ id: item.id, key: item.key, version: item.version, level: item.level, title: item.title });

/** What a job reads, resolved once and stored in its context snapshot. */
export type { BrandScope };

/** Instructions for a model task, by key (`prompt.script_write`), with the version that was read. */
export type ResolvedPrompts = Record<string, { text: string; ref: KnowledgeRef }>;
type WritingItem = GuidanceItem;

export type ResolvedKnowledge = {
  template: ScriptTemplatePayload | null;
  question: QuestionSetPayload | null;
  /** For posts about anything but a dish, or a dish without the price or address the main template needs. */
  open: { template: ScriptTemplatePayload; templateRef: KnowledgeRef | null; question: QuestionSetPayload; questionRef: KnowledgeRef | null };
  bannedPhrases: string[];
  /** The text of the rules in force; every task that writes reads it. */
  ruleTexts: string[];
  /** Every run reads these. */
  refs: KnowledgeRef[];
  /** Read only when a model writes; their refs join the run's refs then (plan 9c). */
  prompts: ResolvedPrompts;
  personalFormulas: WritingItem[];
  /** Suggestions, also read only by the model writer (plan 8.2, 5b): a few that suit each step, never the whole store. */
  writing: { principles: WritingItem[]; concepts: WritingItem[]; exemplars: WritingItem[]; formulas: WritingItem[]; caption: WritingItem[]; shoot: WritingItem[] };
  /** The principles that suit picking ideas, and those that suit the strategy. */
  guidance: { idea: WritingItem[]; strategy: WritingItem[] };
  /** The criteria the judge marks (plan 8.4, 5c): those of `script_qc` checked by `judge`. */
  scriptQc: { criteria: { id: string; text: string }[]; ref: KnowledgeRef } | null;
  /** The shop's voice (plan 7.1, 4a): the template fills `{greeting}` and `{pronoun}` from it, a model reads it all. */
  voice: { payload: VoicePayload; ref: KnowledgeRef } | null;
  /** The shop's confirmed lessons still in date, at most three, newest first (plan 7.2, 4b). */
  lessons: WritingItem[];
  /** What the team remembers about the shop (plan 7.4, 4d): confirmed facts still valid, newest confirmed first. */
  memory: WritingItem[];
  /** The brand's confirmed profile answers (plan 14, 8b); each reader takes the fields meant for it. */
  answers: AnswerItem[];
  /** The confirmed sections of its strategy (design 3.5); empty until the brand has one, and nothing changes then. */
  strategy: StrategyItem[];
};

/** Examples are long; the writer reads at most this many (plan 8.2), the first by key. */
const exemplarLimit = 2;
/** The formulas are the formats to choose between, each a line or two; the concept patterns are longer. */
const formulaLimit = 7;
const conceptLimit = 3;
/** A writer reads at most this many of a shop's lessons (plan 7.2). */
export const lessonLimit = 3;
/** How a lesson appears among what a run read: it is not a knowledge item, so it has no version history of its own. */
export const lessonRef = (lesson: { id: string; text: string }): KnowledgeRef => ({
  id: lesson.id, key: 'brand.lesson', version: 1, level: 'brand', title: lesson.text.length > 80 ? `${lesson.text.slice(0, 79)}…` : lesson.text,
});

/** How a fact appears among what a run read: like a lesson, not a knowledge item. */
export const factRef = (fact: { id: string; text: string }): KnowledgeRef => ({
  id: fact.id, key: 'brand.fact', version: 1, level: 'brand', title: fact.text.length > 80 ? `${fact.text.slice(0, 79)}…` : fact.text,
});
/** The facts writers read: confirmed, neither invalidated nor replaced, of the whole shop (not of a campaign). */
export const readableFacts = (brandId: string) => ({ brandId, scope: 'brand', status: 'confirmed', invalidatedAt: null, supersededById: null });

/** The facts a reader gets, newest confirmed first: the lasting ones, and only the latest few about how a post was taken. */
export async function factsRead(db: Pick<Prisma.TransactionClient, 'brandFact'>, brandId: string) {
  const orderBy = [{ lastConfirmedAt: 'desc' as const }, { id: 'asc' as const }];
  const reactions = await db.brandFact.findMany({ where: { ...readableFacts(brandId), topic: 'reaction' }, orderBy, take: reactionLimit });
  const lasting = await db.brandFact.findMany({ where: { ...readableFacts(brandId), topic: { not: 'reaction' } }, orderBy, take: factLimit - reactions.length });
  return [...lasting, ...reactions];
}

type Placed = { item: KnowledgeItem; effective: boolean; note: string | null };

/**
 * Inside one key, wider levels come first. A locked item wins over everything more specific; otherwise the most
 * specific override wins and additive items always apply. Different keys never affect each other.
 */
function place(items: KnowledgeItem[]): Placed[] {
  const groups = new Map<string, KnowledgeItem[]>();
  for (const item of items) groups.set(item.key, [...groups.get(item.key) ?? [], item]);
  const placed: Placed[] = [];
  for (const group of groups.values()) {
    group.sort((a, b) => rank[a.level] - rank[b.level]);
    const locked = group.find((item) => item.mergePolicy === 'locked');
    const winner = locked ?? [...group].reverse().find((item) => item.mergePolicy === 'override');
    for (const item of group) {
      if (locked) {
        placed.push(item === locked
          ? { item, effective: true, note: null }
          : { item, effective: false, note: rank[item.level] > rank[locked.level] ? `Tầng ${knowledgeLevelLabels[locked.level]} đã khoá mục này` : `Tầng ${knowledgeLevelLabels[locked.level]} khoá và thay mục này` });
      } else if (item.mergePolicy === 'additive' || item === winner) {
        placed.push({ item, effective: true, note: null });
      } else {
        placed.push({ item, effective: false, note: `Bị thay bởi bản ở tầng ${knowledgeLevelLabels[winner?.level ?? item.level]}` });
      }
    }
  }
  return placed.sort((a, b) => rank[a.item.level] - rank[b.item.level] || a.item.key.localeCompare(b.item.key));
}

function payloadIssues(kind: KnowledgeItem['kind'], payload: unknown): KnowledgeIssue[] {
  const parsed = knowledgePayloadSchemas[kind].safeParse(payload);
  return parsed.success ? [] : parsed.error.issues.map((issue) => ({ path: ['payload', ...issue.path].join('.'), message: issue.message }));
}

/** JSON with object keys sorted: Postgres jsonb does not keep key order, so plain stringify cannot tell "same content". */
const canonical = (value: unknown): string => JSON.stringify(value, (_key, inner: unknown) => (inner && typeof inner === 'object' && !Array.isArray(inner)
  ? Object.fromEntries(Object.entries(inner as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right)))
  : inner));

const invalid = (issues: KnowledgeIssue[]) => new ApiError(400, 'INVALID_INPUT', issues[0]?.message ?? 'Kiểm tra lại nội dung.', issues);

@Injectable()
export class KnowledgeService {
  constructor(private readonly database: Database, private readonly audit: AuditService, private readonly settings: SettingsService) {}

  /**
   * Published items for a brand's tiers and channel type; with a line of work, only the items for that line or for all
   * lines. A trial passes the draft as `swap`: it stands in for the published version of its key on its tier.
   */
  private async applicable(db: Db, brand: BrandScope, stream?: string, swap?: KnowledgeItem) {
    const scopes = scopesFor(brand);
    let items = await db.knowledgeItem.findMany({ where: { status: 'published', scope: { in: scopes } } });
    if (swap) items = [...items.filter((item) => item.scope !== swap.scope || item.key !== swap.key), ...(scopes.includes(swap.scope) ? [swap] : [])];
    return place(items.filter((item) => (!item.channelTypes.length || item.channelTypes.includes(brand.channelType)) &&
      (!stream || !item.streams.length || item.streams.includes(stream))));
  }

  /** The knowledge a brand's jobs of one line of work read right now. */
  async resolveFor(db: Db, brandId: string, stream: string): Promise<ResolvedKnowledge> {
    const brand = await db.brand.findUniqueOrThrow({ where: { id: brandId }, select: { id: true, industry: true, subIndustry: true, channelType: true } });
    return this.resolveWith(db, brand, stream);
  }

  /** The same resolution for any scope, with a draft in place of its published version when trying it. */
  async resolveWith(db: Db, brand: BrandScope, stream: string, swap?: KnowledgeItem): Promise<ResolvedKnowledge> {
    const effective = (await this.applicable(db, brand, stream, swap)).filter((row) => row.effective).map((row) => row.item);
    const slot = (kind: KnowledgeItem['kind'], key: string) => effective.find((item) => item.kind === kind && item.key === key);
    const templateItem = slot('script_template', knowledgeSlots.storyScript);
    const questionItem = slot('question_set', knowledgeSlots.storyQuestion);
    const openItem = slot('script_template', knowledgeSlots.openScript);
    const openTemplate = openItem && storyTemplatePayloadSchema.safeParse(openItem.payload).data;
    const openAskItem = slot('question_set', knowledgeSlots.openQuestion);
    const openQuestion = openAskItem && questionSetPayloadSchema.safeParse(openAskItem.payload).data;
    // Copied into each run's snapshot, so a later built-in or published version never changes a post half way.
    const open = {
      template: openTemplate ?? defaultOpenTemplate, templateRef: openItem && openTemplate ? refOf(openItem) : null,
      question: openQuestion ?? defaultOpenQuestion, questionRef: openAskItem && openQuestion ? refOf(openAskItem) : null,
    };
    const rules = effective.filter((item) => item.kind === 'rule');
    const template = templateItem ? storyTemplatePayloadSchema.safeParse(templateItem.payload).data ?? null : null;
    const question = questionItem ? questionSetPayloadSchema.safeParse(questionItem.payload).data ?? null : null;
    const bannedPhrases = [...new Set(rules.flatMap((item) => rulePayloadSchema.safeParse(item.payload).data?.bannedPhrases ?? []))];
    const ruleTexts = [...new Set(rules.flatMap((item) => rulePayloadSchema.safeParse(item.payload).data?.text ?? []))];
    const voiceItem = slot('voice', knowledgeSlots.brandVoice);
    const voicePayload = voiceItem ? voicePayloadSchema.safeParse(voiceItem.payload).data : undefined;
    const voice = voiceItem && voicePayload ? { payload: voicePayload, ref: refOf(voiceItem) } : null;
    const used = [template && templateItem, question && questionItem, ...rules, voice && voiceItem].filter((item): item is KnowledgeItem => Boolean(item));
    const prompts: ResolvedPrompts = {};
    for (const item of effective.filter((row) => row.kind === 'prompt')) {
      const payload = knowledgePayloadSchemas.prompt.safeParse(item.payload);
      if (payload.success) prompts[item.key] = { text: payload.data.text, ref: refOf(item) };
    }
    const byKey = (kind: KnowledgeItem['kind']) => effective.filter((item) => item.kind === kind).sort((a, b) => a.key.localeCompare(b.key) || rank[a.level] - rank[b.level]);
    const candidate = (item: KnowledgeItem, text: string): GuidanceCandidate => ({ text, ref: refOf(item), forChannel: item.channelTypes.length > 0, forStream: item.streams.length > 0 });
    const principles = byKey('principle').flatMap((item) => {
      const payload = knowledgePayloadSchemas.principle.safeParse(item.payload).data;
      return payload ? [{ ...candidate(item, payload.text), ...(payload.group ? { group: payload.group } : {}) }] : [];
    });
    const writing = {
      principles: principlesFor('script', principles), caption: principlesFor('caption', principles), shoot: principlesFor('shoot', principles),
      formulas: closestFew(byKey('script_template').flatMap((item) => {
        const payload = formulaTemplatePayloadSchema.safeParse(item.payload).data;
        return payload ? [candidate(item, `${payload.name}: ${payload.structure.join(' → ')}. ${payload.principle}`)] : [];
      }), formulaLimit),
      concepts: closestFew(byKey('concept_pattern').flatMap((item) => {
        const payload = knowledgePayloadSchemas.concept_pattern.safeParse(item.payload).data;
        return payload ? [candidate(item, [`${payload.name}: ${payload.description}`, ...(payload.example ? [`Ví dụ: ${payload.example}`] : [])].join('\n'))] : [];
      }), conceptLimit),
      exemplars: byKey('exemplar').flatMap((item) => {
        const payload = knowledgePayloadSchemas.exemplar.safeParse(item.payload).data;
        return payload ? [{ text: [payload.text, ...(payload.note ? [`Vì sao tốt: ${payload.note}`] : [])].join('\n'), ref: refOf(item) }] : [];
      }).slice(0, exemplarLimit),
    };
    const guidance = { idea: principlesFor('idea', principles), strategy: principlesFor('strategy', principles) };
    const personalFormulas = brand.channelType === 'personal' ? personalFormulaKeys.flatMap((key) => {
      const item = slot('script_template', key);
      const payload = item && formulaTemplatePayloadSchema.safeParse(item.payload).data;
      return item && payload ? [{
        ref: refOf(item), text: `${payload.name}: ${payload.structure.join(' → ')}. ${payload.principle ?? ''}`.trim(),
      }] : [];
    }) : [];
    const rubricItem = slot('rubric', knowledgeSlots.scriptQc);
    const rubric = rubricItem ? knowledgePayloadSchemas.rubric.safeParse(rubricItem.payload).data : undefined;
    const judged = rubric?.criteria.filter((criterion) => criterion.checkedBy === 'judge').map(({ id, text }) => ({ id, text })) ?? [];
    const scriptQc = rubricItem && judged.length ? { criteria: judged, ref: refOf(rubricItem) } : null;
    const lessons = brand.id ? (await db.brandLesson.findMany({
      where: { brandId: brand.id, status: 'confirmed', expiresAt: { gt: new Date() } }, orderBy: [{ confirmedAt: 'desc' }, { id: 'asc' }], take: lessonLimit,
    })).map((lesson) => ({ text: lesson.text, ref: lessonRef(lesson) })) : [];
    const memory = brand.id ? (await factsRead(db, brand.id)).map((fact) => ({ text: `${factTopicLabels[fact.topic as keyof typeof factTopicLabels] ?? fact.topic}: ${fact.text}`, ref: factRef(fact) })) : [];
    const answers = brand.id ? await confirmedAnswers(db, brand.id) : [];
    const strategy = brand.id ? await confirmedStrategy(db, brand.id) : [];
    return underHealthRule({ template, question, open, bannedPhrases, ruleTexts, refs: used.map(refOf), prompts, personalFormulas, writing, guidance, scriptQc, voice, lessons, memory, answers, strategy }, brand.industry);
  }

  /** The wording of the profile's questions, and of the two about the strategy, as published for this brand; the most specific tier wins. */
  async profileQuestions(db: Db, brandId: string) {
    const brand = await db.brand.findUniqueOrThrow({ where: { id: brandId }, select: { id: true, industry: true, subIndustry: true, channelType: true } });
    const asked = new Map<BrandField | AskedSection, QuestionSetPayload['questions'][number]>();
    for (const { item, effective } of await this.applicable(db, brand)) {
      if (!effective || item.kind !== 'question_set' || !item.key.startsWith(profileQuestionPrefix)) continue;
      for (const question of questionSetPayloadSchema.safeParse(item.payload).data?.questions ?? []) {
        const about = question.field ?? question.section;
        if (about) asked.set(about, question);
      }
    }
    return asked;
  }

  /** The brand's own voice as in use, for its members to read and edit. */
  async brandVoice(db: Db, brandId: string) {
    const item = await db.knowledgeItem.findFirst({ where: { scope: `brand:${brandId}`, key: knowledgeSlots.brandVoice, status: 'published' } });
    const payload = item && voicePayloadSchema.safeParse(item.payload).data;
    return item && payload ? { version: item.version, payload } : null;
  }

  /**
   * A member edits the voice of their own brand: a new version in use at once, the one before it archived. It is the same
   * item staff edit; a staff draft stays a draft. The template says the greeting as it is, so it follows the story's rules.
   */
  async saveBrandVoice(tx: Prisma.TransactionClient, brandId: string, payload: VoicePayload, seenVersion: number, userId: string) {
    const scope = `brand:${brandId}`;
    const key = knowledgeSlots.brandVoice;
    if (((await this.brandVoice(tx, brandId))?.version ?? 0) !== seenVersion) throw conflict();
    const said = [payload.selfPronoun, payload.audiencePronoun, payload.greeting, payload.intro, payload.closing, payload.catchphrases].filter(Boolean).join('\n');
    if (hasContactOrPrice(said)) throw new ApiError(400, 'INVALID_INPUT', 'Bạn không cần ghi giá, số điện thoại hay địa chỉ ở đây. Đội lấy từ phần Dữ kiện.');
    const banned = bannedPhraseIn(said, (await this.resolveFor(tx, brandId, videoStream)).bannedPhrases);
    if (banned) throw new ApiError(400, 'INVALID_INPUT', `Bạn viết lại giúp mình, tránh cụm «${banned}» vì ${bannedReason(banned)}.`);
    const last = await tx.knowledgeItem.aggregate({ where: { scope, key }, _max: { version: true } });
    const version = (last._max.version ?? 0) + 1;
    const reason = 'Thành viên sửa giọng trong Hồ sơ';
    await this.archiveCurrent(tx, scope, key, version, userId);
    // Published from the start: a key has one draft at most, and staff may have one open.
    const item = await tx.knowledgeItem.create({
      data: {
        status: 'published', publishedAt: new Date(), publishedById: userId,
        scope, level: 'brand', brandId, kind: 'voice', key, version, title: 'Giọng thương hiệu',
        payload: payload as Prisma.InputJsonValue, mergePolicy: 'override', channelTypes: [], streams: [], changeNote: 'Sửa trong Hồ sơ', createdById: userId,
      },
    });
    await this.audit.record(tx, { entity: 'knowledge_item', entityId: item.id, to: 'published', actorId: userId, reason });
  }

  async resolved(brandId: string) {
    const brand = await this.database.brand.findUnique({ where: { id: brandId }, select: { id: true, name: true, industry: true, subIndustry: true, channelType: true } });
    if (!brand) throw notFound();
    const placed = await this.applicable(this.database, brand);
    const resolved = await this.resolveFor(this.database, brandId, videoStream);
    const missing = [
      ...(resolved.template ? [] : ['Khung kịch bản video kể chuyện (story_video.script): chưa có bản đang dùng. Bài viết theo khung sẽ dùng khung chung cho mọi ngành.']),
      ...(resolved.question ? [] : ['Câu hỏi xin câu chuyện (story_video.question): chưa có bản đang dùng. Khi cần câu chuyện, đội hỏi bằng câu chung cho mọi ngành.']),
    ];
    return knowledgeResolvedSchema.parse({
      brand,
      items: placed.map(({ item, effective, note }) => ({ ...refOf(item), kind: item.kind, mergePolicy: item.mergePolicy, effective, note })),
      missing,
    });
  }

  private async names(ids: (string | null)[]) {
    const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    const [users, brands] = await Promise.all([
      this.database.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } }),
      this.database.brand.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } }),
    ]);
    return new Map([...users, ...brands].map((row) => [row.id, row.name]));
  }

  private async runCounts() {
    const rows = await this.database.$queryRaw<{ id: string; runs: bigint }[]>`
      SELECT ref->>'id' AS id, count(*) AS runs FROM job_runs, jsonb_array_elements(knowledge_refs) AS ref GROUP BY 1`;
    return new Map(rows.map((row) => [row.id, Number(row.runs)]));
  }

  private present(item: KnowledgeItem, names: Map<string, string>) {
    return knowledgeItemSchema.parse({
      ...item, createdAt: item.createdAt.toISOString(), updatedAt: item.updatedAt.toISOString(), publishedAt: item.publishedAt?.toISOString() ?? null,
      brandName: item.brandId ? names.get(item.brandId) ?? null : null,
      createdByName: item.createdById ? names.get(item.createdById) ?? null : null,
      publishedByName: item.publishedById ? names.get(item.publishedById) ?? null : null,
    });
  }

  async list(filter: { level: KnowledgeLevel | 'all'; drafts: boolean; q?: string; stream?: string }) {
    const items = await this.database.knowledgeItem.findMany({ where: { status: { in: ['draft', 'published'] } }, orderBy: [{ scope: 'asc' }, { key: 'asc' }, { version: 'desc' }] });
    const [names, runs] = await Promise.all([this.names(items.map((item) => item.brandId)), this.runCounts()]);
    const allVersions = await this.database.knowledgeItem.findMany({ select: { id: true, scope: true, key: true } });
    const entries = new Map<string, { published?: KnowledgeItem; draft?: KnowledgeItem }>();
    for (const item of items) {
      const entry = entries.get(`${item.scope} ${item.key}`) ?? {};
      if (item.status === 'published') entry.published = item; else entry.draft = item;
      entries.set(`${item.scope} ${item.key}`, entry);
    }
    const rows = [...entries.entries()].map(([id, entry]) => {
      const head = (entry.draft ?? entry.published) as KnowledgeItem;
      const ref = (item?: KnowledgeItem) => (item ? { id: item.id, version: item.version, at: (item.publishedAt ?? item.updatedAt).toISOString() } : null);
      return {
        scope: head.scope, level: head.level, scopeCode: head.scopeCode, brandName: head.brandId ? names.get(head.brandId) ?? null : null,
        kind: head.kind, key: head.key, title: head.title, mergePolicy: head.mergePolicy,
        published: ref(entry.published), draft: ref(entry.draft), usedBy: knowledgeUsedBy(head.kind, head.key),
        source: knowledgeSourceSchema.nullable().catch(null).parse(head.source ?? null), channelTypes: head.channelTypes, streams: head.streams,
        runs: allVersions.filter((row) => `${row.scope} ${row.key}` === id).reduce((sum, row) => sum + (runs.get(row.id) ?? 0), 0),
      };
    });
    const q = filter.q?.trim().toLowerCase();
    const data = rows
      .filter((row) => filter.level === 'all' || row.level === filter.level)
      .filter((row) => !filter.drafts || row.draft)
      .filter((row) => !filter.stream || !row.streams.length || row.streams.includes(filter.stream))
      .filter((row) => !q || `${row.title} ${row.key} ${row.scopeCode ?? ''} ${row.brandName ?? ''}`.toLowerCase().includes(q))
      .sort((a, b) => rank[a.level] - rank[b.level] || a.key.localeCompare(b.key));
    const counts = Object.fromEntries(knowledgeLevels.map((level) => [level, rows.filter((row) => row.level === level).length]));
    const { meta } = await this.settings.get();
    return knowledgeListSchema.parse({
      data, counts: { all: rows.length, ...counts, drafts: rows.filter((row) => row.draft).length },
      catalog: { streams: meta.knowledgeStreams, sources: meta.knowledgeSources },
    });
  }

  /** Problems that block publishing: the payload shape, and for templates, text that would bypass the fact slots or the banned phrases. */
  private async issues(item: Pick<KnowledgeItem, 'kind' | 'payload' | 'scope' | 'key'>): Promise<KnowledgeIssue[]> {
    const shape = payloadIssues(item.kind, item.payload);
    if (shape.length || item.kind !== 'script_template') return shape;
    const story = storyTemplatePayloadSchema.safeParse(item.payload);
    if (!story.success) return shape;
    const template = story.data;
    const rules = await this.database.knowledgeItem.findMany({ where: { status: 'published', kind: 'rule', scope: { in: ['system', item.scope] } } });
    const banned = rules.flatMap((rule) => rulePayloadSchema.safeParse(rule.payload).data?.bannedPhrases ?? []);
    const texts: [string, string][] = [
      ...template.beats.map((beat, index): [string, string] => [`payload.beats.${index}.line`, beat.line]),
      ['payload.caption', template.caption],
      ...template.shots.map((shot, index): [string, string] => [`payload.shots.${index}.description`, shot.description]),
    ];
    const found: KnowledgeIssue[] = [];
    for (const [path, value] of texts) {
      const literal = value.replace(/\{[a-z_]+\}|\[\[|\]\]/g, ' ');
      if (hasContactOrPrice(literal)) found.push({ path, message: 'Giá, số điện thoại và địa chỉ chỉ được lấy từ ô {price}, {address}; không viết thẳng vào khung.' });
      const phrase = bannedPhraseIn(literal, banned);
      if (phrase) found.push({ path, message: `Có cụm từ bị cấm «${phrase}».` });
    }
    if (item.key === knowledgeSlots.openScript) {
      // It is filled for posts with no price or address, so it may not depend on either.
      const needed = [...template.beats.map((beat) => beat.line), template.caption].flatMap(requiredPlaceholdersIn);
      if (needed.includes('price') || needed.includes('address')) found.push({ path: 'payload', message: 'Đặt phần có {price}, {address} trong [[…]] để bài không có giá hay địa chỉ thì bỏ phần đó.' });
      if (template.shots.some((shot) => shot.onScreen === 'address')) found.push({ path: 'payload.shots', message: 'Khung này không đặt địa chỉ làm chữ trên hình, vì có bài không có địa chỉ.' });
    } else if (!placeholdersIn(template.beats[2].line).includes('address') && !placeholdersIn(template.caption).includes('address')) {
      found.push({ path: 'payload.beats.2.line', message: 'Cần {address} ở cảnh cuối hoặc caption để khách biết quán ở đâu.' });
    }
    return found;
  }

  async detail(id: string) {
    const item = await this.database.knowledgeItem.findUnique({ where: { id } });
    if (!item) throw notFound();
    const versions = await this.database.knowledgeItem.findMany({ where: { scope: item.scope, key: item.key }, orderBy: { version: 'desc' } });
    const [names, runs] = await Promise.all([this.names([item.brandId, ...versions.flatMap((row) => [row.createdById, row.publishedById])]), this.runCounts()]);
    return knowledgeDetailSchema.parse({
      item: this.present(item, names),
      versions: versions.map((row) => ({
        id: row.id, version: row.version, status: row.status, changeNote: row.changeNote, createdAt: row.createdAt.toISOString(),
        publishedAt: row.publishedAt?.toISOString() ?? null, createdByName: row.createdById ? names.get(row.createdById) ?? null : null,
      })),
      usedBy: knowledgeUsedBy(item.kind, item.key),
      runs: versions.reduce((sum, row) => sum + (runs.get(row.id) ?? 0), 0),
      issues: item.status === 'draft' ? await this.issues(item) : [],
      trial: item.status === 'draft' ? await this.latestTrial(item) : null,
      release: item.status === 'published' ? await this.release(item, versions) : null,
    });
  }

  /** The newest trial of this draft, shown with who it would reach. */
  async latestTrial(item: KnowledgeItem) {
    const run = await this.database.evalRun.findFirst({ where: { itemId: item.id }, orderBy: { createdAt: 'desc' } });
    return run ? this.presentTrial(run, item) : null;
  }

  async presentTrial(run: EvalRun, item: KnowledgeItem | null) {
    const [by, impact] = await Promise.all([
      this.database.user.findUnique({ where: { id: run.createdById }, select: { name: true } }),
      item ? this.impact(item) : { brands: 0, openRuns: 0 },
    ]);
    return evalRunSchema.parse({
      id: run.id, itemId: run.itemId, itemVersion: run.itemVersion, at: run.createdAt.toISOString(), byName: by?.name ?? null,
      total: run.total, passed: run.passed, baselinePassed: run.baselinePassed, results: run.results, baseline: run.baseline, impact,
      fresh: !item || run.createdAt >= item.updatedAt,
    });
  }

  /** Brands whose jobs would read this tier, and their open steps still pinned to the version now in use. */
  private async impact(item: KnowledgeItem) {
    const channel = item.channelTypes.length ? { channelType: { in: item.channelTypes } } : {};
    const brands = await this.database.brand.count({
      where: item.level === 'system' ? channel : item.level === 'industry' ? { ...channel, industry: item.scopeCode ?? '' }
        : item.level === 'sub_industry' ? { ...channel, subIndustry: item.scopeCode ?? '' } : { id: item.brandId ?? '' },
    });
    const current = await this.database.knowledgeItem.findFirst({ where: { scope: item.scope, key: item.key, status: 'published' }, select: { id: true } });
    const [row] = current ? await this.database.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM job_runs WHERE state IN ('queued','waiting_user','waiting_credit','waiting_allowance','needs_review')
        AND knowledge_refs @> ${JSON.stringify([{ id: current.id }])}::jsonb` : [];
    return { brands, openRuns: row?.n ?? 0 };
  }

  /** Steps that read a version fail at what rate in the 7 days after it went live, against the version before it. */
  async releaseStats(id: string, previousId: string | null, publishedAt: Date) {
    return (await this.releasesStats([{ id, previousId, publishedAt }])).get(id)!;
  }

  /** The same for many releases in one pass over the runs: the monitor asks every minute, so it may not cost a scan each. */
  async releasesStats(releases: { id: string; previousId: string | null; publishedAt: Date }[]) {
    const week = 7 * 24 * 3_600_000;
    const windows = releases.flatMap(({ id, previousId, publishedAt }) => [
      { release: id, part: 'after', ref: id, from: publishedAt, to: new Date(publishedAt.getTime() + week) },
      ...(previousId ? [{ release: id, part: 'before', ref: previousId, from: new Date(publishedAt.getTime() - week), to: publishedAt }] : []),
    ]);
    const stats = new Map(releases.map(({ id }) => [id, { after: { runs: 0, failed: 0 }, before: { runs: 0, failed: 0 } }]));
    if (!windows.length) return stats;
    const rows = await this.database.$queryRaw<{ release: string; part: 'after' | 'before'; runs: number; failed: number }[]>`
      WITH windows AS (
        SELECT * FROM jsonb_to_recordset(${JSON.stringify(windows)}::jsonb) AS w(release text, part text, ref text, "from" timestamptz, "to" timestamptz)
      ), reads AS MATERIALIZED (
        SELECT DISTINCT a.id, a.outcome, a.finished_at, r.ref->>'id' AS ref
        FROM job_attempts a CROSS JOIN LATERAL jsonb_array_elements(CASE jsonb_typeof(a.knowledge_refs) WHEN 'array' THEN a.knowledge_refs ELSE '[]'::jsonb END) AS r(ref)
        WHERE a.finished_at >= (SELECT min("from") FROM windows) AND a.finished_at < (SELECT max("to") FROM windows)
      )
      SELECT w.release, w.part, count(*)::int AS runs, count(*) FILTER (WHERE reads.outcome = 'failed')::int AS failed
      FROM windows w JOIN reads ON reads.ref = w.ref AND reads.finished_at >= w."from" AND reads.finished_at < w."to"
      GROUP BY w.release, w.part`;
    for (const { release, part, runs, failed } of rows) stats.get(release)![part] = { runs, failed };
    return stats;
  }

  private async release(item: KnowledgeItem, versions: KnowledgeItem[]) {
    if (!item.publishedAt) return null;
    const previous = versions.find((row) => row.version < item.version && row.status === 'archived') ?? null;
    return knowledgeReleaseSchema.parse({
      ...await this.releaseStats(item.id, previous?.id ?? null, item.publishedAt),
      previous: previous && { id: previous.id, version: previous.version },
    });
  }

  /**
   * The brake: a draft goes live only after a trial run since its last edit that is not worse than what is in use,
   * unless someone writes why it should go live anyway.
   */
  private async gate(db: Db, item: KnowledgeItem, reason?: string) {
    if (reason) return;
    const trial = await db.evalRun.findFirst({ where: { itemId: item.id }, orderBy: { createdAt: 'desc' } });
    if (!trial || trial.createdAt < item.updatedAt) {
      throw new ApiError(409, 'NEEDS_TRIAL', `${item.title}: chạy thử trên bộ bài mẫu trước khi đăng, hoặc ghi lý do vẫn đăng.`);
    }
    if (trial.passed < trial.baselinePassed) {
      throw new ApiError(409, 'WORSE_THAN_LIVE', `${item.title}: bản nháp đạt ${trial.passed}/${trial.total}, bản đang dùng ${trial.baselinePassed}/${trial.total}. Ghi lý do nếu vẫn đăng.`);
    }
  }

  private async checkStreams(tx: Prisma.TransactionClient, streams: string[], path = 'streams') {
    if (!streams.length) return;
    const { meta } = await this.settings.get(tx);
    const unknown = streams.find((stream) => !meta.knowledgeStreams.some((item) => item.id === stream));
    if (unknown) throw invalid([{ path, message: `Chưa có mảng «${unknown}» trong Cài đặt.` }]);
  }

  private async checkScope(tx: Prisma.TransactionClient, input: KnowledgeInput) {
    await this.checkStreams(tx, input.streams);
    if (input.level === 'industry') {
      const { meta } = await this.settings.get(tx);
      if (!meta.industries.some((industry) => industry.id === input.scopeCode)) throw invalid([{ path: 'scopeCode', message: 'Chưa có ngành với mã này trong Cài đặt.' }]);
    }
    if (input.level === 'brand' && !await tx.brand.findUnique({ where: { id: input.brandId ?? '' }, select: { id: true } })) {
      throw invalid([{ path: 'brandId', message: 'Không tìm thấy thương hiệu.' }]);
    }
  }

  private async createDraft(tx: Prisma.TransactionClient, input: KnowledgeInput, actorId: string, index?: number) {
    const prefix = index === undefined ? '' : `items.${index}.`;
    const shape = payloadIssues(input.kind, input.payload);
    if (shape.length) throw invalid(shape.map((issue) => ({ ...issue, path: prefix + issue.path })));
    await this.checkScope(tx, input);
    const scope = scopeOf(input);
    if (await tx.knowledgeItem.findFirst({ where: { scope, key: input.key }, select: { id: true } })) {
      throw new ApiError(409, 'DUPLICATE', `Tầng này đã có mục «${input.key}». Mở mục đó và tạo bản nháp mới.`, [{ path: `${prefix}key`, message: 'Mã đã tồn tại ở tầng này.' }]);
    }
    const item = await tx.knowledgeItem.create({
      data: {
        scope, level: input.level, scopeCode: input.scopeCode, brandId: input.brandId, kind: input.kind, key: input.key, version: 1,
        title: input.title, payload: input.payload as Prisma.InputJsonValue, mergePolicy: input.mergePolicy, channelTypes: input.channelTypes,
        streams: input.streams, changeNote: input.changeNote, source: input.source ?? undefined, createdById: actorId,
      },
    });
    await this.audit.record(tx, { entity: 'knowledge_item', entityId: item.id, to: 'draft', actorId, reason: `Tạo ${item.key} v1` });
    return item;
  }

  /** A draft made inside another change, such as promoting lessons (plan 7.2): same checks and audit as `create`. */
  createDraftIn(tx: Prisma.TransactionClient, input: KnowledgeInput, actorId: string) {
    return this.createDraft(tx, input, actorId);
  }

  create(input: KnowledgeInput, actorId: string) {
    return this.database.$transaction(async (tx) => ({ id: (await this.createDraft(tx, input, actorId)).id }));
  }

  /** All or nothing: one bad item rejects the whole batch, with the item's index in the error path. */
  import(items: KnowledgeInput[], actorId: string) {
    const keys = items.map((item) => `${scopeOf(item)} ${item.key}`);
    const duplicate = keys.findIndex((key, index) => keys.indexOf(key) !== index);
    if (duplicate >= 0) throw invalid([{ path: `items.${duplicate}.key`, message: 'Mã bị lặp trong danh sách nhập.' }]);
    return this.database.$transaction(async (tx) => {
      for (const [index, item] of items.entries()) await this.createDraft(tx, item, actorId, index);
      return { created: items.length };
    });
  }

  async update(id: string, input: KnowledgeUpdate, actorId: string) {
    return this.database.$transaction(async (tx) => {
      const item = await tx.knowledgeItem.findUnique({ where: { id } });
      if (!item) throw notFound();
      if (item.status !== 'draft') throw new ApiError(409, 'INVALID_STATE', 'Chỉ sửa được bản nháp. Tạo bản nháp mới từ phiên bản này.');
      const shape = payloadIssues(item.kind, input.payload);
      if (shape.length) throw invalid(shape);
      await this.checkStreams(tx, input.streams);
      await tx.knowledgeItem.update({
        where: { id },
        data: {
          title: input.title, payload: input.payload as Prisma.InputJsonValue, mergePolicy: input.mergePolicy, channelTypes: input.channelTypes,
          streams: input.streams, changeNote: input.changeNote,
        },
      });
      await this.audit.record(tx, { entity: 'knowledge_item', entityId: id, from: 'draft', to: 'draft', actorId, reason: 'Sửa bản nháp' });
      return { id };
    });
  }

  /** A new draft copies any version, so going back to an older version is "draft from v2, then publish". */
  async draftFrom(id: string, actorId: string) {
    return this.database.$transaction(async (tx) => {
      const source = await tx.knowledgeItem.findUnique({ where: { id } });
      if (!source) throw notFound();
      const existing = await tx.knowledgeItem.findFirst({ where: { scope: source.scope, key: source.key, status: 'draft' } });
      if (existing) return { id: existing.id, existing: true };
      const last = await tx.knowledgeItem.aggregate({ where: { scope: source.scope, key: source.key }, _max: { version: true } });
      const version = (last._max.version ?? 0) + 1;
      const draft = await tx.knowledgeItem.create({
        data: {
          scope: source.scope, level: source.level, scopeCode: source.scopeCode, brandId: source.brandId, kind: source.kind, key: source.key,
          version, title: source.title, payload: source.payload as Prisma.InputJsonValue, mergePolicy: source.mergePolicy,
          channelTypes: source.channelTypes, streams: source.streams, source: source.source ?? undefined, changeNote: `Từ phiên bản ${source.version}`, createdById: actorId,
        },
      });
      await this.audit.record(tx, { entity: 'knowledge_item', entityId: draft.id, to: 'draft', actorId, reason: `Bản nháp v${version} từ v${source.version}` });
      return { id: draft.id, existing: false };
    });
  }

  private async archiveCurrent(tx: Prisma.TransactionClient, scope: string, key: string, nextVersion: number, actorId: string) {
    const current = await tx.knowledgeItem.findFirst({ where: { scope, key, status: 'published' } });
    if (!current) return;
    await tx.knowledgeItem.update({ where: { id: current.id }, data: { status: 'archived' } });
    await this.audit.record(tx, { entity: 'knowledge_item', entityId: current.id, from: 'published', to: 'archived', actorId, reason: `Thay bằng v${nextVersion}` });
  }

  private async publishIn(tx: Prisma.TransactionClient, item: KnowledgeItem, actorId: string, reason?: string) {
    await this.archiveCurrent(tx, item.scope, item.key, item.version, actorId);
    const published = await tx.knowledgeItem.updateMany({ where: { id: item.id, status: 'draft' }, data: { status: 'published', publishedAt: new Date(), publishedById: actorId } });
    if (!published.count) throw new ApiError(409, 'INVALID_STATE', 'Bản nháp vừa thay đổi. Tải lại và thử lại.');
    await this.audit.record(tx, { entity: 'knowledge_item', entityId: item.id, from: 'draft', to: 'published', actorId, reason: reason ?? `Phát hành ${item.key} v${item.version}` });
  }

  async publish(id: string, actorId: string, reason?: string) {
    const item = await this.database.knowledgeItem.findUnique({ where: { id } });
    if (!item) throw notFound();
    if (item.status !== 'draft') throw new ApiError(409, 'INVALID_STATE', 'Chỉ phát hành được bản nháp.');
    const issues = await this.issues(item);
    if (issues.length) throw invalid(issues);
    await this.gate(this.database, item, reason);
    return this.database.$transaction(async (tx) => {
      await this.publishIn(tx, item, actorId, reason ? `Đăng ${item.key} v${item.version}: ${reason}` : undefined);
      return { id, version: item.version };
    });
  }

  /** Every draft of one document module goes live together, after the module's owner has approved it; one bad item stops all. */
  async publishSection(input: KnowledgeSectionPublish, actorId: string) {
    const drafts = await this.sectionDrafts(this.database, input.doc, input.section);
    if (!drafts.length) throw new ApiError(409, 'NOTHING_TO_PUBLISH', 'Module này không còn bản nháp nào.');
    for (const item of drafts) {
      const issues = await this.issues(item);
      if (issues.length) throw invalid(issues.map((issue) => ({ path: `${item.key}.${issue.path}`, message: `${item.title}: ${issue.message}` })));
    }
    for (const item of drafts) await this.gate(this.database, item, input.force ? input.note : undefined);
    return this.database.$transaction(async (tx) => {
      const locked = await this.sectionDrafts(tx, input.doc, input.section);
      if (locked.length !== drafts.length) throw new ApiError(409, 'INVALID_STATE', 'Module vừa thay đổi. Tải lại và thử lại.');
      for (const item of locked) await this.publishIn(tx, item, actorId, `Duyệt module ${input.section}: ${input.note}`);
      return { published: locked.length };
    });
  }

  private sectionDrafts(db: Db, doc: string, section: string) {
    return db.knowledgeItem.findMany({
      where: { status: 'draft', AND: [{ source: { path: ['doc'], equals: doc } }, { source: { path: ['section'], equals: section } }] },
      orderBy: { key: 'asc' },
    });
  }

  /**
   * Loads a document's items as drafts and can run again: a new key becomes v1, an open draft takes the new content, and a
   * published item whose content changed gets a new draft version. Nothing is published here.
   */
  async syncDrafts(input: KnowledgeInput[], actorId: string) {
    // Callers inside the API pass items that skipped schema defaults; a missing list means "every line".
    const items = input.map((item) => ({ ...item, payload: neutralWording(item), channelTypes: item.channelTypes ?? [], streams: item.streams ?? [] }));
    const keys = items.map((item) => `${scopeOf(item)} ${item.key}`);
    const duplicate = keys.findIndex((key, index) => keys.indexOf(key) !== index);
    if (duplicate >= 0) throw invalid([{ path: `items.${duplicate}.key`, message: 'Mã bị lặp trong danh sách nhập.' }]);
    for (const [index, item] of items.entries()) {
      const shape = payloadIssues(item.kind, item.payload);
      if (shape.length) throw invalid(shape.map((issue) => ({ ...issue, path: `items.${index}.${issue.path}` })));
    }
    return this.database.$transaction(async (tx) => {
      for (const [index, item] of items.entries()) await this.checkStreams(tx, item.streams, `items.${index}.streams`);
      const counts = { created: 0, updated: 0, unchanged: 0 };
      for (const [index, input] of items.entries()) {
        const scope = scopeOf(input);
        const versions = await tx.knowledgeItem.findMany({ where: { scope, key: input.key }, orderBy: { version: 'desc' } });
        if (!versions.length) {
          await this.createDraft(tx, input, actorId, index);
          counts.created += 1;
          continue;
        }
        if (versions[0].kind !== input.kind) throw invalid([{ path: `items.${index}.kind`, message: `Mục «${input.key}» đã có với loại khác.` }]);
        const content = { title: input.title, payload: input.payload as Prisma.InputJsonValue, mergePolicy: input.mergePolicy, channelTypes: input.channelTypes, streams: input.streams, source: input.source ?? undefined };
        const same = (item: KnowledgeItem) => item.title === input.title && canonical(item.payload) === canonical(input.payload) &&
          item.mergePolicy === input.mergePolicy && canonical(item.channelTypes) === canonical(input.channelTypes) && canonical(item.streams) === canonical(input.streams) &&
          canonical(item.source ?? null) === canonical(input.source ?? null);
        const draft = versions.find((item) => item.status === 'draft');
        const live = versions.find((item) => item.status === 'published');
        if (draft) {
          if (same(draft)) { counts.unchanged += 1; continue; }
          await tx.knowledgeItem.update({ where: { id: draft.id }, data: content });
          await this.audit.record(tx, { entity: 'knowledge_item', entityId: draft.id, from: 'draft', to: 'draft', actorId, reason: 'Nạp lại từ tài liệu' });
          counts.updated += 1;
        } else if (live && same(live)) {
          counts.unchanged += 1;
        } else {
          const version = versions[0].version + 1;
          const created = await tx.knowledgeItem.create({
            data: { ...content, scope, level: input.level, scopeCode: input.scopeCode, brandId: input.brandId, kind: input.kind, key: input.key, version, changeNote: 'Nạp lại từ tài liệu', createdById: actorId },
          });
          await this.audit.record(tx, { entity: 'knowledge_item', entityId: created.id, to: 'draft', actorId, reason: `Bản nháp v${version} nạp từ tài liệu` });
          counts.updated += 1;
        }
      }
      return counts;
    }, { timeout: 120_000 });
  }

  async archive(id: string, actorId: string) {
    return this.database.$transaction(async (tx) => {
      const item = await tx.knowledgeItem.findUnique({ where: { id } });
      if (!item) throw notFound();
      if (item.status === 'archived') return { id };
      if (item.status === 'published' && Object.values(knowledgeSlots).includes(item.key as never)) {
        throw new ApiError(409, 'IN_USE', 'Quy trình video đang đọc mục này. Hãy phát hành bản mới thay vì lưu trữ.');
      }
      await tx.knowledgeItem.update({ where: { id }, data: { status: 'archived' } });
      await this.audit.record(tx, { entity: 'knowledge_item', entityId: id, from: item.status, to: 'archived', actorId, reason: item.status === 'draft' ? 'Bỏ bản nháp' : 'Ngừng dùng' });
      return { id };
    });
  }
}
