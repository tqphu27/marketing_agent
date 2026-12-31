import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  maxAssumptions, maxPillars, minPillars, pillarSchema, pillarsSchema, pillarsText, promptKeyOf, sharePercents, strategyBodyLimit, strategySectionHints, strategySectionLabels, strategySections,
  assumptionsText, type Assumption, type StrategySection, type StrategySource, type StrategySourceType, brandFieldLabels,
} from '@campaign/shared';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Database } from '../../core/database';
import { AiRouteService } from './ai-routes';
import { answersFor } from './brand-answers';
import { buildPrompt } from './context-builder';
import { guidanceBlock, recordingRefs } from './guidance';
import type { ResolvedKnowledge } from './knowledge.service';
import { claimsCause } from './learning-signals';
import { remainingModelAllowance } from './model-allowance';
import { MODEL_CLIENT, type ModelClient } from './model-client';
import type { StrategyProposal } from './strategy';
import { askModel, type TaskRequest } from './task-request';
import { droppedItem, numbersIn, refusalOf } from './text-rules';
import { rulesBlock } from './video-writer';

/** Sections the team writes as text; pillars and guesses have a shape of their own. */
const written = ['goal', 'audience', 'position', 'rhythm', 'tried'] as const;

export type StrategyFacts = {
  brand: { id: string; name: string; channelType: string; industry: string };
  dishes: string[];
  stories: { id: string; text: string }[];
  /** Posts with numbers, newest first. */
  posts: { id: string; text: string }[];
  /** Finds from the web the owner confirmed, one row for each. */
  research: { id: string; text: string }[];
};

/** Asked when a section is left empty and the model gave no question of its own. */
const gapQuestions: Record<Exclude<StrategySection, 'assumptions'>, string> = {
  goal: 'Ba tháng tới bạn muốn thấy điều gì thay đổi? Đo bằng gì?', audience: 'Người bạn muốn thấy bài nhất là ai, họ đang cần gì?',
  position: 'Điều gì ở bạn mà nơi khác không có, và có chuyện nào chứng minh?', pillars: 'Bạn muốn kênh nói về những mảng nào là chính?',
  rhythm: 'Mỗi tuần bạn muốn đăng mấy bài, và ngày nào hợp nhất?', tried: 'Bạn từng đăng kiểu nào mà được phản ứng tốt?',
};

const strings = (description: string) => ({ type: 'array', items: { type: 'string' }, description });
const sourcesJson = strings('Mã các dữ liệu làm căn cứ, ví dụ A1, S2, M1.');
const pillarsJson = (description: string) => ({ type: 'array', description, items: {
  type: 'object', required: ['name', 'percent', 'purpose', 'angles'], additionalProperties: false,
  properties: {
    name: { type: 'string', description: 'Tên ngắn, dưới 60 ký tự.' }, percent: { type: 'integer' }, purpose: { type: 'string', description: 'Trụ này để làm gì, dưới 160 ký tự.' },
    angles: strings('Tối đa 4 góc kể hay dùng, mỗi góc vài chữ.'),
  },
} });
const reply = z.object({ sections: z.array(z.unknown()), pillars: z.array(z.unknown()), pillarSources: z.array(z.string()), assumptions: z.array(z.unknown()) });
const sectionReply = z.object({ section: z.enum(written), body: z.string().trim().min(5).max(strategyBodyLimit), sources: z.array(z.string()), perWeek: z.int() });
const pillarReply = pillarSchema.extend({ percent: z.number().positive() });
const assumptionReply = z.object({
  kind: z.enum(['guess', 'gap']), section: z.string(), text: z.string().trim().min(2).max(240), question: z.string().trim().min(5).max(240),
});

const refreshReply = z.object({ changes: z.array(z.unknown()) });
const changeReply = z.object({
  section: z.enum([...written, 'pillars']), body: z.string().trim().max(strategyBodyLimit), pillars: z.array(z.unknown()), perWeek: z.int(),
  sources: z.array(z.string()), reason: z.string().trim().min(5).max(300),
});
/** A change that rests on numbers alone names at least this many posts. */
const postsBehindChange = 3;
type Task = 'strategy_draft' | 'strategy_refresh';
type Why = (text: string) => string | null;
type SourcesOf = (codes: string[]) => StrategySource[];

/**
 * Drafts a brand's strategy when a route for `strategy_draft` can run (design 3.4). Every section names the data it
 * rests on, and code looks each one up: a section with no real source, or with a number nobody gave, is left empty and
 * becomes a question instead.
 */
@Injectable()
export class StrategyDrafter {
  private readonly logger = new Logger('StrategyDrafter');

  constructor(private readonly database: Database, private readonly routes: AiRouteService, @Inject(MODEL_CLIENT) private readonly client: ModelClient) {}

  private async route(task: Task, brandId: string) {
    const route = await this.routes.routeOf(task, brandId);
    return route?.executor === 'api' && this.client.readyFor(route.provider) ? route : null;
  }

  async byApp(brandId: string, task: Task = 'strategy_draft') {
    return (await this.routes.routeOf(task, brandId))?.executor === 'mcp';
  }

  /** An outside app spends nothing of the brand's allowance, as with the writing steps. */
  async ready(brandId: string, task: Task = 'strategy_draft') {
    return await this.byApp(brandId, task) || (Boolean(await this.route(task, brandId)) && await remainingModelAllowance(this.database, brandId) > 0);
  }

  /** What the model reads about a brand, each piece with a code it must name as a source, and the checks on what it writes. */
  private ask(task: Task, facts: StrategyFacts, knowledge: ResolvedKnowledge, request: string) {
    const { brand } = facts;
    const known = new Map<string, StrategySource>();
    const texts: string[] = [];
    const evidence = (letter: string, type: StrategySourceType, rows: { id: string; text: string }[]) => rows.map((row, index) => {
      known.set(`${letter}${index + 1}`, { type, ref: row.id, quote: row.text.replace(/\s+/g, ' ').slice(0, 300) });
      texts.push(row.text);
      return `[${letter}${index + 1}] ${row.text}`;
    });
    const list = (title: string, rows: string[]) => (rows.length ? [title, ...rows].join('\n') : null);
    const fields = answersFor(knowledge.answers, 'idea').map((row) => ({ id: row.ref.id, text: `${brandFieldLabels[row.field]}: ${row.text}` }));
    const built = recordingRefs(buildPrompt(task, knowledge.prompts[promptKeyOf(task)], {
      rules: rulesBlock(knowledge),
      'knowledge:principles': guidanceBlock(knowledge.guidance?.strategy),
      brand_profile: [`${brand.channelType === 'personal' ? 'Kênh cá nhân' : 'Thương hiệu'}: ${brand.name} (ngành ${brand.industry})`, facts.dishes.length ? `Món, sản phẩm, dịch vụ, chủ đề: ${facts.dishes.join('; ')}` : null].filter(Boolean).join('\n'),
      brand_answers: list('Hồ sơ, chính họ xác nhận:', evidence('A', 'owner', fields)),
      brand_strategy: list(task === 'strategy_draft' ? 'Các mục chiến lược đã duyệt, giữ nguyên và viết phần còn lại cho khớp:' : 'Chiến lược đang dùng, họ đã duyệt:', evidence('C', 'owner', (knowledge.strategy ?? []).filter((row) => row.section !== 'assumptions').map((row) => ({ id: row.ref.id, text: `${strategySectionLabels[row.section]}: ${row.text}` })))),
      brand_research: list('Tìm được trên mạng, họ đã xác nhận. Là chuyện của nơi khác, chỉ để tham khảo:', evidence('W', 'research', facts.research)),
      brand_story: list('Chuyện thật họ kể:', evidence('S', 'owner', facts.stories)),
      brand_facts: list('Điều đội đã ghi nhớ, họ đã xác nhận:', evidence('F', 'owner', knowledge.memory.map((row) => ({ id: row.ref.id, text: row.text })))),
      brand_lessons: list('Bài học từ các bài trước:', evidence('L', 'lesson', knowledge.lessons.map((row) => ({ id: row.ref.id, text: row.text })))),
      post: list('Bài đã đăng có số liệu, mới nhất trước:', evidence('M', 'metric', facts.posts)),
    }, request), knowledge.guidance?.strategy);
    const allowed = new Set([...texts, ...facts.dishes].flatMap(numbersIn));
    const why: Why = (text) => {
      const refused = refusalOf(text, knowledge.bannedPhrases);
      if (refused) return refused;
      const unknown = numbersIn(text).find((value) => value.length >= 2 && value !== '90' && !allowed.has(value));
      return unknown ? `có số ${unknown} không có trong dữ liệu` : null;
    };
    const sourcesOf: SourcesOf = (codes) => [...new Set(codes.map((code) => code.replace(/[[\]\s]/g, '')))].flatMap((code) => known.get(code) ?? []);
    return { built, why, sourcesOf };
  }

  /** `wanted`: the sections to fill. Null when nothing usable came back. */
  async draft(facts: StrategyFacts, wanted: StrategySection[], open: Assumption[], knowledge: ResolvedKnowledge): Promise<StrategyProposal[] | null> {
    return this.answer(facts.brand.id, 'strategy_draft', () => this.draftRequest(facts, wanted, open, knowledge));
  }

  /** Another look at what is in use. Null when nothing readable came back. */
  async refresh(facts: StrategyFacts, sections: StrategySection[], declined: string[], knowledge: ResolvedKnowledge): Promise<StrategyProposal[] | null> {
    return this.answer(facts.brand.id, 'strategy_refresh', () => this.refreshRequest(facts, sections, declined, knowledge));
  }

  private async answer(brandId: string, task: Task, request: () => TaskRequest<StrategyProposal[]>) {
    const route = await this.route(task, brandId);
    if (!route) return null;
    try {
      return await askModel(this.client, route, brandId, request());
    } catch (error) {
      this.logger.warn(`${task === 'strategy_draft' ? 'Không soạn được chiến lược cho' : 'Không xem lại được chiến lược của'} ${brandId}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  draftRequest(facts: StrategyFacts, wanted: StrategySection[], open: Assumption[], knowledge: ResolvedKnowledge): TaskRequest<StrategyProposal[]> {
    const { built, why, sourcesOf } = this.ask('strategy_draft', facts, knowledge, [
      `Viết các mục sau: ${wanted.map((section) => `${section} (${strategySectionLabels[section]}: ${strategySectionHints[section]})`).join('; ')}.`,
      open.length ? `Những điều đang chờ hỏi, đừng đưa lại:\n${open.map((item) => `- ${item.question}`).join('\n')}` : null,
    ].filter(Boolean).join('\n\n'));
    return { task: 'strategy_draft', built, schema: this.schema(), maxTokens: 8_000, read: (data, dropped) => this.collect(reply.parse(data), wanted, open, why, sourcesOf, dropped) };
  }

  /**
   * Another look (design 3.4): only sections worth changing come back, each resting on something other than the strategy
   * itself. `declined`: what the owner already said no to.
   */
  refreshRequest(facts: StrategyFacts, sections: StrategySection[], declined: string[], knowledge: ResolvedKnowledge): TaskRequest<StrategyProposal[]> {
    const { built, why, sourcesOf } = this.ask('strategy_refresh', facts, knowledge, [
      `Các mục được phép đề xuất đổi: ${sections.map((section) => `${section} (${strategySectionLabels[section]})`).join('; ')}.`,
      declined.length ? `Họ đã từ chối những bản này, đừng đưa lại:\n${declined.map((text) => `- ${text.replace(/\s+/g, ' ')}`).join('\n')}` : null,
    ].filter(Boolean).join('\n\n'));
    return { task: 'strategy_refresh', built, schema: this.refreshSchema(sections), maxTokens: 6_000, read: (data, dropped) => {
      const own = new Set((knowledge.strategy ?? []).map((row) => row.ref.id));
      const made = new Map<StrategySection, StrategyProposal>();
      for (const raw of refreshReply.parse(data).changes) {
        const row = changeReply.safeParse(raw).data;
        if (!row || !sections.includes(row.section) || made.has(row.section)) continue;
        const sources = sourcesOf(row.sources).filter((source) => !own.has(source.ref));
        const thin = sources.every((source) => source.type === 'metric') && sources.length < postsBehindChange;
        const drop = (reason: string) => dropped?.push(droppedItem(strategySectionLabels[row.section], reason));
        const refused = !sources.length ? 'không dẫn được dữ liệu nào ngoài chính chiến lược đang dùng'
          : thin ? `chỉ dựa vào số liệu của dưới ${postsBehindChange} bài`
            : why(row.reason) ?? (claimsCause(row.reason) ? 'lý do khẳng định nguyên nhân' : null);
        if (refused) { drop(refused); continue; }
        const base = { section: row.section, sources, reason: row.reason };
        if (row.section === 'pillars') {
          const pillars = this.pillarsFrom(row.pillars, why, dropped);
          if (pillars) made.set('pillars', { ...base, ...pillars });
        } else {
          const bad = row.body.length < 5 ? 'nội dung quá ngắn' : why(row.body) ?? (row.section === 'tried' && claimsCause(row.body) ? 'khẳng định nguyên nhân' : null);
          if (bad) { drop(bad); continue; }
          const perWeek = row.section === 'rhythm' && row.perWeek >= 1 && row.perWeek <= 7 ? row.perWeek : undefined;
          made.set(row.section, { ...base, body: row.body, ...(perWeek ? { data: { perWeek } } : {}) });
        }
      }
      return strategySections.flatMap((section) => made.get(section) ?? []);
    } };
  }

  private pillarsFrom(raws: unknown[], why: Why, dropped?: string[]) {
    const drop = (reason: string) => { dropped?.push(droppedItem(strategySectionLabels.pillars, reason)); return null; };
    const rows = raws.flatMap((raw) => pillarReply.safeParse(raw).data ?? []).slice(0, maxPillars);
    if (rows.length < minPillars || new Set(rows.map((row) => row.name.toLocaleLowerCase('vi-VN'))).size !== rows.length) return drop(`cần ${minPillars} đến ${maxPillars} trụ cột khác tên`);
    const percents = sharePercents(rows.map((row) => row.percent));
    const pillars = pillarsSchema.safeParse(rows.map((row, index) => ({ ...row, percent: percents[index] }))).data;
    if (!pillars) return drop('trụ cột thiếu phần hoặc quá dài');
    const bad = why(pillars.map((row) => [row.name, row.purpose, ...row.angles].join('. ')).join('\n'));
    if (bad) return drop(bad);
    const body = pillarsText(pillars);
    return body.length <= strategyBodyLimit ? { body, data: { pillars } } : drop('quá dài');
  }

  private collect(parsed: z.infer<typeof reply>, wanted: StrategySection[], open: Assumption[], why: Why, sourcesOf: SourcesOf, dropped?: string[]) {
    const made = new Map<StrategySection, StrategyProposal>();
    for (const raw of parsed.sections) {
      const row = sectionReply.safeParse(raw).data;
      if (!row || !wanted.includes(row.section) || made.has(row.section)) continue;
      const sources = sourcesOf(row.sources);
      const bad = sources.length ? why(row.body) : 'không dẫn được dữ liệu nào';
      if (bad) { dropped?.push(droppedItem(strategySectionLabels[row.section], bad)); continue; }
      const perWeek = row.section === 'rhythm' && row.perWeek >= 1 && row.perWeek <= 7 ? row.perWeek : undefined;
      made.set(row.section, { section: row.section, body: row.body, sources, ...(perWeek ? { data: { perWeek } } : {}) });
    }
    const sources = sourcesOf(parsed.pillarSources);
    if (wanted.includes('pillars') && !sources.length && parsed.pillars.length) dropped?.push(droppedItem(strategySectionLabels.pillars, 'không dẫn được dữ liệu nào'));
    const pillars = wanted.includes('pillars') && sources.length ? this.pillarsFrom(parsed.pillars, why, dropped) : null;
    if (pillars) made.set('pillars', { section: 'pillars', ...pillars, sources });

    // A section left empty is a question to ask, never something made up.
    const asked = parsed.assumptions.flatMap((raw) => {
      const row = assumptionReply.safeParse(raw).data;
      if (!row) return [];
      const section = strategySections.find((item) => item === row.section) ?? null;
      return [{ ...row, section }];
    });
    const gaps = wanted.filter((section): section is Exclude<StrategySection, 'assumptions'> => section !== 'assumptions' && !made.has(section) && !open.some((item) => item.kind === 'gap' && item.section === section))
      .map((section) => ({ kind: 'gap' as const, section, text: `Chưa đủ thông tin cho mục ${strategySectionLabels[section].toLowerCase()}.`, question: asked.find((row) => row.kind === 'gap' && row.section === section)?.question ?? gapQuestions[section] }));
    const guesses = made.size ? asked.filter((row) => row.kind === 'guess' && !open.some((item) => item.question === row.question)) : [];
    const added = [...gaps, ...guesses].map((row): Assumption => ({ ...row, id: randomUUID(), status: 'open' }));
    if (added.length) {
      const assumptions = [...open, ...added].slice(0, maxAssumptions);
      made.set('assumptions', { section: 'assumptions', body: assumptionsText(assumptions), data: { assumptions }, sources: [], reason: open.length ? 'Thêm điều đội chưa chắc khi soạn phần còn thiếu.' : null });
    }
    return strategySections.flatMap((section) => made.get(section) ?? []);
  }

  private refreshSchema(sections: StrategySection[]) {
    return {
      type: 'object', required: ['changes'], additionalProperties: false,
      properties: { changes: { type: 'array', description: 'Chỉ những mục nên đổi. Không có thì để trống.', items: {
        type: 'object', required: ['section', 'body', 'pillars', 'perWeek', 'sources', 'reason'], additionalProperties: false,
        properties: {
          section: { type: 'string', enum: sections }, body: { type: 'string', description: 'Trọn mục sau khi đổi, dưới 600 ký tự. Với pillars thì để trống.' },
          pillars: pillarsJson('Chỉ cho mục pillars: đủ 3 đến 5 trụ cột, tỉ lệ cộng đúng 100. Mục khác để trống.'),
          perWeek: { type: 'integer', description: 'Chỉ cho rhythm: số bài mỗi tuần, 1 đến 7. Mục khác thì 0.' }, sources: sourcesJson,
          reason: { type: 'string', description: 'Một câu: dữ liệu nào cho thấy nên đổi. Không nói nguyên nhân.' },
        },
      } } },
    };
  }

  private schema() {
    return {
      type: 'object', required: ['sections', 'pillars', 'pillarSources', 'assumptions'], additionalProperties: false,
      properties: {
        sections: { type: 'array', description: 'Các mục viết bằng chữ. Mục không đủ căn cứ thì bỏ ra.', items: {
          type: 'object', required: ['section', 'body', 'sources', 'perWeek'], additionalProperties: false,
          properties: {
            section: { type: 'string', enum: [...written] }, body: { type: 'string', description: 'Một đến bốn câu ngắn, dưới 600 ký tự.' }, sources: sourcesJson,
            perWeek: { type: 'integer', description: 'Chỉ cho rhythm: số bài mỗi tuần, 1 đến 7. Mục khác hoặc chưa rõ thì 0.' },
          },
        } },
        pillars: pillarsJson('3 đến 5 trụ cột, tỉ lệ cộng đúng 100. Không được yêu cầu hoặc không đủ căn cứ thì để trống.'),
        pillarSources: sourcesJson,
        assumptions: { type: 'array', description: 'Tối đa 6 điều cần hỏi lại.', items: {
          type: 'object', required: ['kind', 'section', 'text', 'question'], additionalProperties: false,
          properties: {
            kind: { type: 'string', enum: ['guess', 'gap'], description: 'guess: điều bạn suy ra mà chưa ai xác nhận; gap: mục bỏ trống vì thiếu dữ liệu.' },
            section: { type: 'string', enum: strategySections.filter((section) => section !== 'assumptions') },
            text: { type: 'string', description: 'Điều đang đoán hoặc đang thiếu, một câu.' }, question: { type: 'string', description: 'Một câu hỏi ngắn cho chủ, trả lời được ngay, xưng "mình", gọi "bạn".' },
          },
        } },
      },
    };
  }
}
