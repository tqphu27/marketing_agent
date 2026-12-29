import { brandHealthClaim } from '../knowledge/health-claims';
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { brandFieldSchema, chatNoteTopicSchema, factInputTopicSchema, promptKeyOf } from '@campaign/shared';
import { z } from 'zod';
import { CONFIG, type Config } from '../../core/config';
import { Database } from '../../core/database';
import { createAssistantCard } from '../assistant/assistant-cards';
import { lockBrand } from '../assistant/credit-balance';
import { JobsService, queues } from '../jobs/jobs.service';
import { AiRouteService } from '../knowledge/ai-routes';
import { withCallScope } from '../knowledge/call-scope';
import { buildPrompt } from '../knowledge/context-builder';
import { FactService } from '../knowledge/facts';
import { KnowledgeService, readableFacts, videoStream } from '../knowledge/knowledge.service';
import { MODEL_CLIENT, ModelWriteError, type ModelClient, type ModelUsage } from '../knowledge/model-client';
import { ChatBudget } from './chat-budget';
import { ownerSaid } from './owner-words';
import { ProfileQuestions } from './profile-questions';

const reply = z.object({
  facts: z.array(z.object({
    topic: chatNoteTopicSchema, quote: z.string().trim().min(3).max(300), replaces: z.uuid().nullable(),
  }).strict()).max(3),
}).strict();

const normalized = (text: string) => text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

@Injectable()
export class ChatFacts implements OnApplicationBootstrap {
  private readonly logger = new Logger(ChatFacts.name);

  constructor(
    private readonly database: Database,
    private readonly jobs: JobsService,
    private readonly routes: AiRouteService,
    private readonly knowledge: KnowledgeService,
    private readonly facts: FactService,
    private readonly questions: ProfileQuestions,
    private readonly budget: ChatBudget,
    @Inject(MODEL_CLIENT) private readonly model: ModelClient,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  async onApplicationBootstrap() {
    await this.jobs.listen<{ brandId: string; messageId: string }>(queues.factExtract, ({ brandId, messageId }) => this.extract(brandId, messageId));
    await this.jobs.listen(queues.factDeduplicate, () => this.deduplicate());
    await this.jobs.schedule(queues.factDeduplicate, '0 20 * * *');
  }

  async request(brandId: string, messageId: string) {
    if (!this.config.WORKERS_ENABLED) return;
    await this.jobs.send(this.database, queues.factExtract, { brandId, messageId }).catch((error: unknown) => {
      this.logger.error(`Không xếp được việc rút ghi nhớ: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  private async extract(brandId: string, messageId: string) {
    const route = await this.routes.routeOf('fact_extract', brandId);
    if (!route || route.executor !== 'api' || !this.model.readyFor(route.provider) || (await this.budget.access(brandId)).spentOut) return;
    const message = await this.database.chatMessage.findFirst({
      where: { brandId, id: messageId, role: 'user', authorId: { not: null } }, select: { text: true, authorId: true },
    });
    const authorId = message?.authorId;
    if (!authorId || !message?.text.trim()) return;
    const member = await this.database.brandMember.findFirst({ where: { brandId, userId: authorId }, select: { userId: true } });
    if (!member) return;
    const resolved = await this.knowledge.resolveFor(this.database, brandId, videoStream);
    const known = await this.database.brandFact.findMany({ where: readableFacts(brandId), take: 30, orderBy: { lastConfirmedAt: 'desc' }, select: { id: true, topic: true, text: true } });
    const text = message.text;
    const built = buildPrompt('fact_extract', resolved.prompts[promptKeyOf('fact_extract')], {
      brand_facts: JSON.stringify({ notes: known, profile: resolved.answers.map(({ field, text }) => ({ field, text })) }),
      owner_message: JSON.stringify(text),
    }, 'Trả danh sách những điều đáng ghi nhớ.');
    const spent: ModelUsage[] = [];
    try {
      const result = await withCallScope({ chatMessageId: messageId }, () => this.model.complete({
        task: 'fact_extract', brandId, provider: route.provider, model: route.model, effort: route.effort,
        system: built.system, prompt: built.prompt, promptVersion: built.promptVersion, contextReads: built.reads,
        schema: z.toJSONSchema(reply, { target: 'draft-7' }), maxTokens: 1000,
      }));
      spent.push(result.usage);
      const items = reply.parse(result.data).facts;
      await this.database.$transaction(async (tx) => {
        await lockBrand(tx, brandId);
        const notes = await tx.brandFact.findMany({
          where: { brandId, scope: 'brand', status: { in: ['confirmed', 'proposed'] }, invalidatedAt: null, supersededById: null },
          select: { id: true, text: true, status: true, topic: true },
        });
        const knownWords = new Set(notes.map((note) => normalized(note.text)));
        const expiresAt = new Date(Date.now() + this.config.CARD_TTL_HOURS * 3_600_000);
        for (const item of items) {
          if (!ownerSaid(item.quote, [text]) || knownWords.has(normalized(item.quote))) continue;
          // Left out quietly here: the reply to that message has already said why.
          if (item.topic !== 'facts.avoid' && await brandHealthClaim(tx, brandId, item.quote)) continue;
          const field = brandFieldSchema.safeParse(item.topic).data;
          if (field) {
            const previous = resolved.answers.find((answer) => answer.field === field);
            if (previous && !ownerSaid(previous.text, [item.quote])) continue;
            await this.questions.propose(tx, brandId, field, item.quote, authorId, messageId);
          } else {
            const topic = factInputTopicSchema.parse(item.topic);
            const replacesId = notes.find((note) => note.id === item.replaces && note.status === 'confirmed' && note.topic === topic)?.id ?? null;
            const note = await this.facts.create(brandId, { topic, text: item.quote, replacesId }, authorId, tx, messageId);
            await createAssistantCard(tx, brandId, 'fact_review', { title: 'Điều đội ghi nhớ', body: { factId: note.id, text: item.quote } },
              'Đội ghi lại điều này để nhớ khi làm bài, đúng không bạn?', expiresAt);
          }
          knownWords.add(normalized(item.quote));
        }
      });
    } catch (error) {
      if (error instanceof ModelWriteError && error.usage) spent.push(error.usage);
      this.logger.warn(`Không rút được ghi nhớ cho ${brandId}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      if (spent.length) await this.budget.record(brandId, spent, 0);
    }
  }

  /** Merge exact duplicate confirmed notes, keeping the most recently confirmed record. */
  private async deduplicate() {
    await this.database.$executeRaw`
      WITH duplicates AS (
        SELECT id,
          first_value(id) OVER (PARTITION BY brand_id, scope, topic, lower(btrim(text))
            ORDER BY last_confirmed_at DESC NULLS LAST, id) AS kept
        FROM brand_facts
        WHERE scope = 'brand' AND status = 'confirmed' AND invalidated_at IS NULL AND superseded_by_id IS NULL
      )
      UPDATE brand_facts AS fact
      SET superseded_by_id = duplicates.kept, invalidated_at = now()
      FROM duplicates
      WHERE fact.id = duplicates.id AND duplicates.id != duplicates.kept
        AND fact.status = 'confirmed' AND fact.invalidated_at IS NULL AND fact.superseded_by_id IS NULL
    `;
  }
}
