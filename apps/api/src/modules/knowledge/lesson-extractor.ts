import { Inject, Injectable, Logger } from '@nestjs/common';
import { promptKeyOf, revisionsForLesson } from '@campaign/shared';
import { z } from 'zod';
import { Database } from '../../core/database';
import { AiRouteService } from './ai-routes';
import { buildPrompt } from './context-builder';
import type { ResolvedKnowledge } from './knowledge.service';
import { claimsCause, type LearningGroup } from './learning-signals';
import { remainingModelAllowance } from './model-allowance';
import { MODEL_CLIENT, type ModelClient } from './model-client';
import { askModel, type TaskRequest } from './task-request';
import { droppedItem, numbersIn, refusalOf } from './text-rules';

/** `basis`: what the owner reads under the lesson, counted by code. */
export type FoundLesson = { text: string; contentIds: string[]; basis: string };
/** At most this many from one look, so it never turns into a pile of cards. */
const maxLessons = 2;

const reply = z.object({ lessons: z.array(z.unknown()) });
const lessonReply = z.object({ group: z.string(), text: z.string().trim().min(10).max(300), sources: z.array(z.string()) });
const schema = {
  type: 'object', required: ['lessons'], additionalProperties: false,
  properties: { lessons: { type: 'array', description: 'Mỗi nhóm tối đa một bài học; nhóm không rút được gì thì bỏ ra.', items: {
    type: 'object', required: ['group', 'text', 'sources'], additionalProperties: false,
    properties: {
      group: { type: 'string', description: 'Mã nhóm, ví dụ G1.' }, text: { type: 'string', description: 'Một câu, dưới 200 ký tự.' },
      sources: { type: 'array', items: { type: 'string' }, description: 'Mã các lời sửa làm căn cứ, ví dụ R1, R3. Nhóm số liệu thì để trống.' },
    },
  } } },
};

/**
 * Puts what repeats into words when a route for `lesson_extract` can run (design 7). The groups, their counts and the
 * posts behind them come from code; a lesson whose sources do not hold is dropped.
 */
@Injectable()
export class LessonExtractor {
  private readonly logger = new Logger('LessonExtractor');

  constructor(private readonly database: Database, private readonly routes: AiRouteService, @Inject(MODEL_CLIENT) private readonly client: ModelClient) {}

  private async route(brandId: string) {
    const route = await this.routes.routeOf('lesson_extract', brandId);
    return route?.executor === 'api' && this.client.readyFor(route.provider) ? route : null;
  }

  async byApp(brandId: string) {
    return (await this.routes.routeOf('lesson_extract', brandId))?.executor === 'mcp';
  }

  /** An outside app spends nothing of the brand's allowance, as with the writing steps. */
  async ready(brandId: string) {
    return await this.byApp(brandId) || (Boolean(await this.route(brandId)) && await remainingModelAllowance(this.database, brandId) > 0);
  }

  /** Null when the model could not be asked or gave nothing readable; an empty list when nothing held up. */
  async find(brandId: string, groups: LearningGroup[], known: string[], knowledge: ResolvedKnowledge): Promise<FoundLesson[] | null> {
    const route = await this.route(brandId);
    if (!route) return null;
    try {
      return await askModel(this.client, route, brandId, this.request(groups, known, knowledge));
    } catch (error) {
      this.logger.warn(`Không rút được bài học cho ${brandId}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  request(groups: LearningGroup[], known: string[], knowledge: ResolvedKnowledge): TaskRequest<FoundLesson[]> {
    const coded = groups.map((group, index) => ({ ...group, code: `G${index + 1}` }));
    let count = 0;
    const rows = new Map<string, LearningGroup['rows'][number] & { group: string }>(coded.flatMap((group) => group.rows.map((row) => [`R${count += 1}`, { ...row, group: group.code }] as const)));
    const built = buildPrompt('lesson_extract', knowledge.prompts[promptKeyOf('lesson_extract')], {
      brand_lessons: known.length ? ['Bài học đã có:', ...known.map((text) => `- ${text}`)].join('\n') : null,
      evidence: coded.map((group) => [
        `[${group.code}] ${group.signal === 'metrics' ? 'Số liệu' : 'Lời sửa'}. ${group.text}`, ...[...rows].filter(([, row]) => row.group === group.code).map(([code, row]) => `  [${code}] ${row.text}`),
      ].join('\n')).join('\n'),
    }, 'Viết bài học cho các nhóm trên.');
    return { task: 'lesson_extract', built, schema, maxTokens: 1_500, read: (data, dropped) => {
      const seen = new Set<string>();
      return reply.parse(data).lessons.flatMap((raw): FoundLesson[] => {
        const lesson = lessonReply.safeParse(raw).data;
        const group = lesson && coded.find((one) => one.code === lesson.group.replace(/[[\]\s]/g, ''));
        if (!lesson || !group || seen.has(group.code)) return [];
        const cited = [...new Set(lesson.sources.map((code) => code.replace(/[[\]\s]/g, '')))].flatMap((code) => { const row = rows.get(code); return row?.group === group.code ? [row] : []; });
        const allowed = new Set([group.text, ...cited.map((row) => row.text)].flatMap(numbersIn));
        const bad = refusalOf(lesson.text, knowledge.bannedPhrases) ?? (claimsCause(lesson.text) ? 'khẳng định nguyên nhân' : null)
          ?? (numbersIn(lesson.text).every((value) => allowed.has(value)) ? null : 'có số không có trong dữ liệu của nhóm')
          ?? (group.signal !== 'metrics' && cited.length < revisionsForLesson ? `cần dẫn ít nhất ${revisionsForLesson} lần sửa` : null);
        if (bad) { dropped?.push(droppedItem(lesson.text, bad)); return []; }
        seen.add(group.code);
        return [group.signal === 'metrics'
          ? { text: lesson.text, contentIds: group.contentIds, basis: `${group.text}. Đây là gợi ý từ những gì hay đi cùng nhau, chưa phải nguyên nhân.` }
          : { text: lesson.text, contentIds: [...new Set(cited.map((row) => row.contentId))], basis: `Bạn đã sửa ${cited.length} lần điều này trong thời gian gần đây.` }];
      }).slice(0, maxLessons);
    } };
  }
}
