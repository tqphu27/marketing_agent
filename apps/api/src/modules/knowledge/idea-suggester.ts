import { Inject, Injectable, Logger } from '@nestjs/common';
import { ideaAngleLabels, ideaAngles, ideaAngleSchema, ideaSuggestionSchema, maxCitedResearch, promptKeyOf, type IdeaAngle, type IdeaSuggestion } from '@campaign/shared';
import { z } from 'zod';
import { Database } from '../../core/database';
import { AiRouteService } from './ai-routes';
import { answersBlock } from './brand-answers';
import { researchBlock, researchCode, type ResearchItem } from './brand-researcher';
import { buildPrompt } from './context-builder';
import { guidanceBlock, recordingRefs } from './guidance';
import type { ResolvedKnowledge } from './knowledge.service';
import { MODEL_CLIENT, type ModelClient } from './model-client';
import { occasionsBlock, type OpenOccasion } from '../occasions/open-occasions';
import { pillarsOf, strategyBlock } from './strategy';
import { askModel, type TaskRequest } from './task-request';
import { droppedItem } from './text-rules';
import { rulesBlock } from './video-writer';

const ideasJsonSchema = {
  type: 'object',
  properties: {
    ideas: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          dish: { type: 'integer', description: 'Số của mục trong danh sách.' },
          topic: { type: 'string', description: 'Chủ đề của video, một câu ngắn, dưới 100 ký tự.' },
          keyMessage: { type: 'string', description: 'Một câu người xem cần nhớ sau khi xem, dưới 150 ký tự.' },
          story: { type: 'integer', description: 'Số của chuyện đã kể dùng cho bài này; 0 nếu không có chuyện hợp.' },
          angle: { type: 'string', enum: [...ideaAngles], description: `Góc kể: ${ideaAngles.map((angle) => `${angle} ${ideaAngleLabels[angle].toLowerCase()}`).join(', ')}.` },
        },
        required: ['dish', 'topic', 'keyMessage', 'story', 'angle'],
        additionalProperties: false,
      },
    },
  },
  required: ['ideas'],
  additionalProperties: false,
} as const;
/** With confirmed pillars, each idea also names the one it belongs to; with occasions ahead, the one it is for; with research, what it used. */
function schemaFor(pillars: readonly string[], occasions: number, findings: number) {
  if (!pillars.length && !occasions && !findings) return ideasJsonSchema;
  const { items } = ideasJsonSchema.properties.ideas;
  return { ...ideasJsonSchema, properties: { ideas: { type: 'array', items: {
    ...items, properties: {
      ...items.properties,
      ...(pillars.length ? { pillar: { type: 'string', enum: [...pillars, ''], description: 'Trụ cột nội dung mà bài này thuộc về; để trống nếu không thuộc trụ cột nào.' } } : {}),
      ...(occasions ? { occasion: { type: 'integer', description: 'Số của dịp trong khối occasions mà bài này nói tới; 0 nếu bài không gắn với dịp nào.' } } : {}),
      ...(findings ? { research: { type: 'array', items: { type: 'string' }, description: 'Mã (R1, R2…) của điều trong khối brand_research mà ý này thật sự dựa vào; để trống nếu không dựa vào điều nào.' } } : {}),
    }, required: [...items.required, ...(pillars.length ? ['pillar'] : []), ...(occasions ? ['occasion'] : []), ...(findings ? ['research'] : [])],
  } } } };
}
const answerSchema = z.object({ ideas: z.array(z.unknown()) });
const pickSchema = ideaSuggestionSchema.extend({ dish: z.int(), story: z.int(), angle: ideaAngleSchema.nullish().catch(null), pillar: z.string().nullish().catch(null), occasion: z.int().nullish().catch(null), research: z.array(z.unknown()).nullish().catch(null) });

/** What the team knows about a brand when it picks the next post by itself. Dishes and stories are answered by position. */
export type BrandHistory = {
  brand: { id: string; name: string; channelType: string; industry: string };
  /** Dishes, products, services or topics, each as the model reads it. */
  dishes: string[];
  /** Newest first. */
  posts: { topic: string; dish: string; day: string; views: number | null; cancelled: boolean }[];
  stories: { text: string; dish: string | null; used: boolean }[];
  /** What the owner confirmed from the web. */
  research?: ResearchItem[];
};
/** `story` is null when no story told before fits: the owner is then asked for one, as for any post. */
export type PickedIdea = IdeaSuggestion & { dish: number; story: number | null; angle: IdeaAngle | null; pillar?: string | null; /** Last day it makes sense, for one about an occasion. */ useUntil?: string | null; occasion?: string | null; /** Confirmed findings it says it used. */ researchIds?: string[] };

export type PickOptions = { count?: number; note?: string; waiting?: string[]; occasions?: OpenOccasion[] };

/** Asking for a post costs the shop nothing yet, so the calls are capped: past this many in 24 hours it gets the templates. */
export const suggestCallsPerDay = 20;
/** Someone is waiting on the button: past this they get the templates. */
const waitMs = 30_000;

/** The next post picked by the model, best first, when an admin routed `idea_suggest`; null means pick by rule. */
@Injectable()
export class IdeaSuggester {
  private readonly logger = new Logger('IdeaSuggester');

  constructor(
    private readonly database: Database, private readonly routes: AiRouteService,
    @Inject(MODEL_CLIENT) private readonly client: ModelClient,
  ) {}

  /** True when an outside app picks for this brand over MCP: only work that can wait asks it. */
  async byApp(brandId: string) {
    return (await this.routes.routeOf('idea_suggest', brandId))?.executor === 'mcp';
  }

  async pick(history: BrandHistory, knowledge: ResolvedKnowledge, options: PickOptions & { waitMs?: number } = {}): Promise<PickedIdea[] | null> {
    const { brand } = history;
    const route = await this.routes.routeOf('idea_suggest', brand.id);
    if (route?.executor !== 'api' || !this.client.readyFor(route.provider)) return null;
    const calls = await this.database.aiCall.count({ where: { task: 'idea_suggest', brandId: brand.id, createdAt: { gt: new Date(Date.now() - 24 * 3_600_000) } } });
    if (calls >= suggestCallsPerDay) return null;
    let timer: NodeJS.Timeout | undefined;
    try {
      const call = askModel(this.client, route, brand.id, this.request(history, knowledge, options));
      const late = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('Quá thời gian chờ.')), options.waitMs ?? waitMs); });
      return await Promise.race([call, late]);
    } catch (error) {
      this.logger.warn(`Không tự chọn được bài mới: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * `note`: what the owner asked for this time; `waiting`: ideas already kept for this brand, not to be given again;
   * `occasions`: the ones ahead that the model may pick from, or leave.
   */
  request({ brand, dishes, posts, stories, research }: BrandHistory, knowledge: ResolvedKnowledge, options: PickOptions = {}): TaskRequest<PickedIdea[]> {
    const count = options.count ?? 3;
    const occasions = options.occasions ?? [];
    const list = (title: string, rows: string[]) => (rows.length ? [title, ...rows.map((row) => `- ${row}`)].join('\n') : null);
    const pillars = pillarsOf(knowledge.strategy).map((row) => row.name);
    const findingIds = (research ?? []).flatMap((row) => row.findingIds ?? []);
    const cited = (codes: unknown[] | null | undefined) => [...new Set((codes ?? []).flatMap((code) => findingIds.find((_, index) => researchCode(index) === String(code).replace(/[[\]\s]/g, '').toUpperCase()) ?? []))].slice(0, maxCitedResearch);
    const built = recordingRefs(buildPrompt('idea_suggest', knowledge.prompts[promptKeyOf('idea_suggest')], {
      rules: rulesBlock(knowledge),
      'knowledge:principles': guidanceBlock(knowledge.guidance?.idea),
      brand_profile: [
        `${brand.channelType === 'personal' ? 'Kênh cá nhân' : 'Thương hiệu'}: ${brand.name} (ngành ${brand.industry})`,
        `Danh sách để chọn:\n${dishes.map((dish, index) => `${index + 1}. ${dish}`).join('\n')}`,
        stories.length ? `Chuyện đã kể:\n${stories.map((row, index) => `${index + 1}. ${row.dish ? `(về ${row.dish}${row.used ? ', đã dùng' : ''}) ` : ''}${row.text}`).join('\n')}` : null,
      ].filter(Boolean).join('\n\n'),
      brand_answers: answersBlock(knowledge.answers, 'idea'),
      brand_strategy: strategyBlock(knowledge.strategy, 'plan'),
      brand_research: researchBlock(research, findingIds.length > 0),
      brand_lessons: list('Bài học từ các bài trước:', knowledge.lessons.map((row) => row.text)),
      brand_facts: list('Điều đã xác nhận:', knowledge.memory.map((row) => row.text)),
      occasions: occasionsBlock(occasions),
      post: list('Các bài đã làm, mới nhất trước:', posts.map((row) => `${row.day}, ${row.dish}: ${row.topic}${row.views === null ? '' : ` (${row.views} lượt xem)`}${row.cancelled ? ' (đã bỏ, không làm)' : ''}`)) ?? 'Chưa làm bài nào.',
    }, [
      options.waiting?.length ? list('Ý đã có sẵn, đừng đưa lại:', options.waiting) : null,
      options.note ? `Chủ thương hiệu dặn cho lần này (làm theo khi không trái luật bắt buộc): "${options.note}"` : null,
      occasions.length ? 'Khối occasions chỉ để gợi ý: dịp nào hợp với mục trong danh sách và với kênh này thì dùng, không hợp thì bỏ qua. Nhiều nhất một nửa số phương án gắn với dịp, trừ khi chủ dặn khác. Không nói họ có món, ưu đãi hay sự kiện riêng cho dịp đó nếu dữ liệu không nói. Bài nhắc tới dịp nào thì ghi số của dịp đó vào occasion.' : null,
      findingIds.length ? 'Ý nào thật sự dựa vào một điều trong khối brand_research thì ghi mã của điều đó vào research; chủ thương hiệu sẽ thấy điều đó cùng link nguồn. Không dựa vào điều nào thì để research trống, đừng gắn cho có.' : null,
      `Chọn bài tiếp theo: đúng ${count} phương án, tốt nhất đứng đầu.${count > 3 ? ' Các phương án sẽ đăng gần nhau nên trải ra nhiều mục và nhiều góc kể, không có hai chủ đề na ná.' : ''}${pillars.length ? ' Chia các phương án theo tỉ lệ trụ cột đã duyệt.' : ''}`,
    ].filter(Boolean).join('\n\n')), knowledge.guidance?.idea);
    return {
      task: 'idea_suggest', built, schema: schemaFor(pillars, occasions.length, findingIds.length), maxTokens: 4_000,
      read: (data, dropped) => answerSchema.parse(data).ideas.flatMap((raw, index) => {
        const row = pickSchema.safeParse(raw).data;
        if (!row || !dishes[row.dish - 1]) {
          dropped?.push(droppedItem(row?.topic ?? `ý thứ ${index + 1}`, row ? 'số mục không có trong danh sách' : 'thiếu trường hoặc quá dài'));
          return [];
        }
        return [{ topic: row.topic, keyMessage: row.keyMessage, dish: row.dish - 1, story: stories[row.story - 1] ? row.story - 1 : null, angle: row.angle ?? null, pillar: pillars.find((name) => name === row.pillar) ?? null, useUntil: occasions[(row.occasion ?? 0) - 1]?.endsOn ?? null, occasion: occasions[(row.occasion ?? 0) - 1]?.name ?? null, researchIds: cited(row.research) }];
      }),
    };
  }
}
