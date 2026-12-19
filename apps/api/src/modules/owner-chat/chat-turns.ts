import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { CONFIG, type Config } from '../../core/config';
import { Database } from '../../core/database';
import { ApiError } from '../../core/http';

/** A turn keeps its hold this long past the last renewal, so a server that died does not block the brand for long. */
const holdMs = 45_000;
const renewMs = 15_000;
/** How long a message waits for the one before it. */
const waitMs = 90_000;
const pollMs = 400;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** One reply at a time for a brand, and a limit on how fast messages come in (plan 10.16). Works across servers. */
@Injectable()
export class ChatTurns {
  constructor(private readonly database: Database, @Inject(CONFIG) private readonly config: Config) {}

  /** Callers hold the brand lock, so messages sent at once are counted one after another. */
  async checkRate(tx: Prisma.TransactionClient, brandId: string) {
    const recent = await tx.chatMessage.count({ where: { brandId, role: 'user', createdAt: { gt: new Date(Date.now() - 60_000) } } });
    if (recent >= this.config.CHAT_MESSAGES_PER_MINUTE) throw new ApiError(429, 'CHAT_TOO_FAST', 'Bạn nhắn hơi nhanh, đội chưa đọc kịp. Chờ khoảng một phút rồi gửi lại nhé.');
  }

  /** Waits for the brand's current reply to finish, then holds the turn. Returns how to give it back, or null when the wait ran out. */
  async take(brandId: string): Promise<(() => Promise<void>) | null> {
    const holder = randomUUID();
    const deadline = Date.now() + waitMs;
    while (!await this.grab(brandId, holder)) {
      if (Date.now() > deadline) return null;
      await pause(pollMs);
    }
    const timer = setInterval(() => {
      void this.database.chatTurn.updateMany({ where: { brandId, holder }, data: { until: new Date(Date.now() + holdMs) } }).catch(() => undefined);
    }, renewMs);
    return async () => {
      clearInterval(timer);
      // Left alone on a failure: the hold runs out by itself.
      await this.database.chatTurn.deleteMany({ where: { brandId, holder } }).catch(() => undefined);
    };
  }

  private async grab(brandId: string, holder: string) {
    const now = new Date();
    return await this.database.$executeRaw`
      INSERT INTO chat_turns (brand_id, holder, until) VALUES (${brandId}::uuid, ${holder}::uuid, ${new Date(now.getTime() + holdMs)})
      ON CONFLICT (brand_id) DO UPDATE SET holder = EXCLUDED.holder, until = EXCLUDED.until WHERE chat_turns.until < ${now}` > 0;
  }
}
