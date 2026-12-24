import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import PgBoss from 'pg-boss';
import { CONFIG, type Config } from '../../core/config';

export const queues = {
  matching: 'matching.invite',
  taskTimer: 'tasks.timer',
  campaignProgress: 'campaigns.progress',
  notification: 'notifications.deliver',
  metricsPlan: 'metrics.plan',
  metricTimer: 'metrics.timer',
  payoutSync: 'payouts.sync',
  reviewTimer: 'submissions.review_sla',
  dispute: 'disputes.open',
  creatorStats: 'creators.stats',
  cleanup: 'core.cleanup',
  campaignCancel: 'tasks.campaign_cancelled',
  cardExpire: 'assistant.card_expire',
  videoWorkflow: 'assistant.video_workflow',
  brandExtract: 'assistant.brand_extract',
  pipelineSweep: 'assistant.pipeline_sweep',
  chatCompact: 'assistant.chat_compact',
  chatArchive: 'assistant.chat_archive',
  adminProposal: 'assistant.admin_proposal',
  factExtract: 'assistant.fact_extract',
  factDeduplicate: 'assistant.fact_deduplicate',
  weekDraft: 'assistant.week_draft',
  strategyDraft: 'assistant.strategy_draft',
  lessonExtract: 'assistant.lesson_extract',
  research: 'assistant.research',
  planAutoApprove: 'assistant.plan_auto_approve',
  postReminders: 'assistant.post_reminders',
  weekAuto: 'assistant.week_auto',
} as const;
const coreQueues = new Set<string>([queues.notification, queues.cleanup, queues.cardExpire, queues.videoWorkflow, queues.brandExtract, queues.pipelineSweep, queues.chatCompact, queues.chatArchive, queues.adminProposal, queues.factExtract, queues.factDeduplicate, queues.weekDraft, queues.strategyDraft, queues.lessonExtract, queues.research, queues.planAutoApprove, queues.postReminders, queues.weekAuto]);
type Queue = (typeof queues)[keyof typeof queues];

@Injectable()
export class JobsService implements OnModuleInit, OnModuleDestroy {
  private readonly boss: PgBoss;
  private readonly logger = new Logger(JobsService.name);

  constructor(@Inject(CONFIG) private readonly config: Config) {
    this.boss = new PgBoss({
      connectionString: config.DATABASE_URL,
      schedule: config.WORKERS_ENABLED,
      supervise: config.WORKERS_ENABLED,
    });
    this.boss.on('error', () => this.logger.error('Không thể xử lý hàng đợi PostgreSQL.'));
  }

  async onModuleInit() {
    await this.boss.start();
    for (const name of Object.values(queues)) {
      const deadLetter = `${name}.failed`;
      await this.boss.createQueue(deadLetter);
      await this.boss.createQueue(name, { name, deadLetter, retryLimit: 5, retryDelay: 15, retryBackoff: true });
    }
  }

  async onModuleDestroy() {
    await this.boss.stop({ graceful: true, wait: true });
  }

  async send(tx: Prisma.TransactionClient, queue: Queue, payload: object, schedule?: Date) {
    const db: PgBoss.Db = {
      // pg-boss supplies a static parameterized SQL statement from its own query builder.
      executeSql: async (query, values: unknown[]) => ({
        rows: await tx.$queryRawUnsafe<unknown[]>(query, ...values),
      }),
    };
    return this.boss.send(queue, payload, { db, startAfter: schedule, retentionDays: 365 });
  }

  async listen<T>(queue: Queue, run: (payload: T) => Promise<unknown>) {
    if (!this.config.WORKERS_ENABLED || !this.active(queue)) return;
    await this.boss.work<T>(queue, { batchSize: 1 }, async (jobs) => {
      for (const job of jobs) await run(job.data);
    });
  }

  /** Jobs that failed every retry land in the queue's dead letter queue; whoever owns the queue settles them here. */
  async listenFailed<T>(queue: Queue, run: (payload: T) => Promise<unknown>) {
    if (!this.config.WORKERS_ENABLED || !this.active(queue)) return;
    await this.boss.work<T>(`${queue}.failed`, { batchSize: 1 }, async (jobs) => {
      for (const job of jobs) await run(job.data);
    });
  }

  async schedule(queue: Queue, cron: string) {
    if (this.config.WORKERS_ENABLED && this.active(queue)) await this.boss.schedule(queue, cron);
  }

  private active(queue: Queue) {
    return this.config.FEATURE_CREATOR_MARKET || coreQueues.has(queue);
  }
}
