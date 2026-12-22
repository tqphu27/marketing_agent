import { Inject, Injectable, Optional } from '@nestjs/common';
import { z } from 'zod';
import { CONFIG, type Config } from '../../core/config';
import { withoutKeys } from '../knowledge/brand-keys';
import type { SourceItem, SourceProvider, SourceRequest, SourceResult } from './source-provider';

const base = 'https://api.apify.com/v2';
const microUsd = 1_000_000;
/** The API holds a request open for at most this long. */
const waitSeconds = 60;
const runSchema = z.object({ data: z.object({ id: z.string().min(1), status: z.string(), defaultDatasetId: z.string().min(1), usageTotalUsd: z.number().nonnegative().nullish() }) });
type Run = z.infer<typeof runSchema>['data'];
const finished = new Set(['SUCCEEDED', 'FAILED', 'TIMED-OUT', 'ABORTED']);

/** Tests put in their own; nothing here calls out without a token. */
export const APIFY_FETCH = Symbol('campaign.apifyFetch');

/**
 * Apify over its REST API (docs.apify.com/api/v2, read on 22/12/2026): start a run with its ceilings, wait, read the
 * dataset. Not tried against the real service yet.
 */
@Injectable()
export class ApifyProvider implements SourceProvider {
  readonly name = 'apify';
  private readonly token: string | undefined;

  constructor(@Inject(CONFIG) config: Config, @Optional() @Inject(APIFY_FETCH) private readonly fetcher: typeof fetch = fetch) {
    this.token = config.APIFY_TOKEN;
  }

  get ready() {
    return this.token !== undefined;
  }

  private async call(path: string, init: { method?: 'GET' | 'POST'; body?: unknown; signal: AbortSignal }): Promise<unknown> {
    const response = await this.fetcher(`${base}${path}`, {
      method: init.method ?? 'GET', signal: init.signal, redirect: 'error',
      // In the header, never in the address: addresses end up in logs.
      headers: { Authorization: `Bearer ${this.token}`, ...(init.body !== undefined && { 'Content-Type': 'application/json' }) },
      ...(init.body !== undefined && { body: JSON.stringify(init.body) }),
    });
    if (!response.ok) throw new Error(`Apify trả lỗi ${response.status}.`);
    return response.json();
  }

  async run({ actor, input, limits, read }: SourceRequest, signal?: AbortSignal): Promise<SourceResult> {
    const nothing = { items: [], costMicroUsd: 0, runId: null };
    if (!this.token) return { ...nothing, status: 'error', detail: 'Máy chủ chưa có APIFY_TOKEN.' };
    const stop = AbortSignal.any([AbortSignal.timeout(limits.timeoutMs), ...(signal ? [signal] : [])]);
    const failure = (error: unknown) => withoutKeys(error instanceof Error ? error.message : String(error), this.token);
    let run: Run;
    try {
      const query = new URLSearchParams({
        maxItems: String(limits.maxItems), maxTotalChargeUsd: String(limits.maxChargeMicroUsd / microUsd), timeout: String(Math.ceil(limits.timeoutMs / 1000)),
      });
      // Not tried again: a second start is a second bill.
      run = runSchema.parse(await this.call(`/actors/${actor.replace('/', '~')}/runs?${query}`, { method: 'POST', body: input, signal: stop })).data;
    } catch (error) {
      return { ...nothing, status: 'error', detail: `Không khởi chạy được, hoặc không nhận được mã lượt chạy: ${failure(error)}` };
    }

    let detail: string | null = null;
    let misses = 0;
    while (!finished.has(run.status)) {
      try {
        run = runSchema.parse(await this.call(`/actor-runs/${run.id}?waitForFinish=${waitSeconds}`, { signal: stop })).data;
        misses = 0;
      } catch (error) {
        misses += 1;
        if (!stop.aborted && misses < 3) {
          await new Promise((resolve) => { setTimeout(resolve, 1_000 * misses); });
          continue;
        }
        detail = stop.aborted ? 'Quá thời gian, đã dừng lượt chạy.' : `Mất liên lạc nên đã dừng lượt chạy: ${failure(error)}`;
        run = await this.halt(run);
        break;
      }
    }
    // The stop above may have fired already; reading what is there gets its own short time.
    const items: SourceItem[] = [];
    try {
      const rows = z.array(z.unknown()).parse(await this.call(`/datasets/${encodeURIComponent(run.defaultDatasetId)}/items?${new URLSearchParams({ format: 'json', clean: 'true', limit: String(limits.maxItems) })}`, { signal: AbortSignal.timeout(30_000) }));
      items.push(...rows.slice(0, limits.maxItems).flatMap((row) => read(row) ?? []));
    } catch (error) {
      detail ??= `Không đọc được kết quả: ${failure(error)}`;
    }
    if (run.status !== 'SUCCEEDED') detail ??= `Lượt chạy kết thúc ở trạng thái ${run.status}.`;
    // With no figure from Apify the most it could have billed is written down, so the number is never too low.
    const costMicroUsd = run.usageTotalUsd == null ? limits.maxChargeMicroUsd : Math.ceil(run.usageTotalUsd * microUsd);
    if (run.usageTotalUsd == null) detail = [detail, 'Apify chưa báo chi phí, ghi theo mức trần.'].filter(Boolean).join(' ');
    return { status: run.status === 'SUCCEEDED' && items.length ? 'ok' : items.length ? 'partial' : 'error', items, costMicroUsd, runId: run.id, detail: detail ?? (items.length ? null : 'Không có kết quả nào dùng được.') };
  }

  /** Stops the run and reads it once more, for its cost. */
  private async halt(run: Run): Promise<Run> {
    try {
      await this.call(`/actor-runs/${run.id}/abort`, { method: 'POST', signal: AbortSignal.timeout(15_000) });
      return runSchema.parse(await this.call(`/actor-runs/${run.id}?waitForFinish=20`, { signal: AbortSignal.timeout(30_000) })).data;
    } catch {
      return run;
    }
  }
}
