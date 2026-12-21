import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { gzip, gunzip } from 'node:zlib';
import { z } from 'zod';
import { CONFIG, type Config } from '../../core/config';
import { Database } from '../../core/database';
import { ApiError } from '../../core/http';
import { vnDate } from '../assistant/week';
import { JobsService, queues } from '../jobs/jobs.service';
import { CHAT_ARCHIVE_STORAGE, type ChatArchiveStorage } from './chat-archive-storage';

const compress = promisify(gzip);
const decompress = promisify(gunzip);
const maxArchiveBytes = 64 * 1024 * 1024;
const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');

const archiveSchema = z.object({
  version: z.literal(1),
  brandId: z.uuid(),
  month: z.string().regex(/^\d{4}-\d{2}$/),
  messages: z.array(z.object({ id: z.uuid(), text: z.string(), attachments: z.json() })),
}).strict();

export type ArchiveMessage = z.infer<typeof archiveSchema>['messages'][number];
const bodyFields = { id: true, text: true, attachments: true } as const;

function monthStart(month: string, offset = 0) {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Date(Date.UTC(year, monthNumber - 1 + offset, 1, -7));
}

@Injectable()
export class ChatArchive implements OnApplicationBootstrap {
  private readonly logger = new Logger(ChatArchive.name);

  constructor(
    private readonly database: Database,
    private readonly jobs: JobsService,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(CHAT_ARCHIVE_STORAGE) private readonly storage: ChatArchiveStorage,
  ) {}

  async onApplicationBootstrap() {
    if (!this.config.CHAT_ARCHIVE_ENABLED) return;
    await this.jobs.listen(queues.chatArchive, () => this.run());
    await this.jobs.schedule(queues.chatArchive, '15 19 * * *');
  }

  async run(now = new Date()) {
    const cutoff = monthStart(vnDate(now).slice(0, 7), -12);
    const batches = await this.database.$queryRaw<{ brandId: string; month: string }[]>`
      SELECT brand_id AS "brandId", to_char(created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM') AS month
      FROM chat_messages
      WHERE created_at < ${cutoff} AND archive_key IS NULL
      GROUP BY brand_id, month
      ORDER BY month, brand_id
      LIMIT 10
    `;
    let failed = false;
    for (const batch of batches) {
      try {
        await this.archiveMonth(batch.brandId, batch.month);
      } catch (error) {
        failed = true;
        this.logger.error(`Lưu trữ chat của ${batch.brandId} tháng ${batch.month}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (failed) throw new Error('Có tháng lưu trữ chưa hoàn tất.');
  }

  private async archiveMonth(brandId: string, month: string) {
    const where = { brandId, archiveKey: null, createdAt: { gte: monthStart(month), lt: monthStart(month, 1) } };
    const orderBy = { id: 'asc' } as const;
    const messages = await this.database.chatMessage.findMany({ where, orderBy, select: bodyFields });
    if (!messages.length) return;
    const source = JSON.stringify(archiveSchema.parse({ version: 1, brandId, month, messages }));
    if (Buffer.byteLength(source) > maxArchiveBytes) throw new Error('Tháng này vượt kích thước bản lưu trữ.');
    // The digest in the key makes a repeated write safe without replacing an object another worker already committed.
    const key = `chat/${brandId}/${month}/${sha(source)}.json.gz`;
    await this.storage.writeOnce(key, await compress(source));
    await this.read(brandId, key);

    await this.database.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM chat_messages
        WHERE brand_id = ${brandId}::uuid AND archive_key IS NULL
          AND created_at >= ${where.createdAt.gte} AND created_at < ${where.createdAt.lt}
        ORDER BY id FOR UPDATE`;
      const current = await tx.chatMessage.findMany({ where, orderBy, select: bodyFields });
      if (!current.length) return; // another worker committed the same month
      if (JSON.stringify(current) !== JSON.stringify(messages)) throw new Error('Nội dung đã thay đổi trong khi lưu trữ; sẽ thử lại.');
      // IDs, dates, card links and file references stay in PostgreSQL for access checks and pagination.
      await tx.$executeRaw`
        UPDATE chat_messages AS message
        SET archive_key = ${key}, text = '', attachments = (
          SELECT coalesce(jsonb_agg(item - 'reading' - 'failed' ORDER BY position), '[]'::jsonb)
          FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(message.attachments) = 'array' THEN message.attachments ELSE '[]'::jsonb END
          ) WITH ORDINALITY AS attachments(item, position)
          WHERE jsonb_typeof(item) = 'object'
        )
        WHERE brand_id = ${brandId}::uuid AND archive_key IS NULL
          AND created_at >= ${where.createdAt.gte} AND created_at < ${where.createdAt.lt}
      `;
    }, { timeout: 30_000 });
  }

  async read(brandId: string, key: string) {
    const match = /^chat\/([0-9a-f-]+)\/(\d{4}-\d{2})\/([0-9a-f]{64})\.json\.gz$/.exec(key);
    if (!match || match[1] !== brandId) throw new Error('Sai phạm vi bản lưu trữ hội thoại.');
    const packed = await this.storage.read(key);
    const raw = await decompress(packed, { maxOutputLength: maxArchiveBytes });
    const archive = archiveSchema.parse(JSON.parse(raw.toString('utf8')));
    if (archive.brandId !== brandId || archive.month !== match[2] || sha(raw) !== match[3]) {
      throw new Error('Bản lưu trữ hội thoại sai nội dung hoặc mã kiểm tra.');
    }
    return new Map(archive.messages.map((message) => [message.id, message]));
  }

  /** Only called after the caller has checked access to this brand's thread. */
  async hydrate<T extends { id: string; archiveKey: string | null; text: string }>(brandId: string, rows: T[]) {
    const keys = [...new Set(rows.flatMap((row) => row.archiveKey ? [row.archiveKey] : []))];
    if (!keys.length) return rows;
    try {
      const archives = new Map(await Promise.all(keys.map(async (key) => [key, await this.read(brandId, key)] as const)));
      return rows.map((row) => {
        if (!row.archiveKey) return row;
        const stored = archives.get(row.archiveKey)?.get(row.id);
        if (!stored) throw new Error('Không có tin nhắn trong bản lưu trữ.');
        return { ...row, text: stored.text };
      });
    } catch (error) {
      this.logger.error(`Đọc lịch sử của ${brandId}: ${error instanceof Error ? error.message : String(error)}`);
      throw new ApiError(503, 'CHAT_ARCHIVE_UNAVAILABLE', 'Chưa mở được lịch sử đã lưu trữ. Bạn thử lại sau nhé.');
    }
  }
}
