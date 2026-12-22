/** What a run may use up. The provider is told all three, and the run is stopped here if it does not keep to them. */
export type SourceLimits = { maxItems: number; maxChargeMicroUsd: number; timeoutMs: number };

/** One public thing found: a post, a video, a place. No author names, no contacts (design section 9). */
export type SourceItem = { url: string; text: string; at: string | null; figures: Record<string, number> };

export type SourceRequest = { actor: string; input: Record<string, unknown>; limits: SourceLimits; read(raw: unknown): SourceItem | null };

export type SourceResult = {
  /** partial: stopped at a limit, with what it had. */
  status: 'ok' | 'partial' | 'error';
  items: SourceItem[];
  /** What the provider billed, whatever came of the run. */
  costMicroUsd: number;
  runId: string | null;
  detail: string | null;
};

/** A seller of public data (design 6.3). Another one is another class; who calls it does not change. */
export interface SourceProvider {
  readonly name: string;
  /** False without its key: nothing runs. */
  readonly ready: boolean;
  /** Never throws for a run that failed: what it cost still has to be written down. */
  run(request: SourceRequest, signal?: AbortSignal): Promise<SourceResult>;
}

/** Injection token, so tests put in a provider that calls nobody. */
export const SOURCE_PROVIDER = Symbol('campaign.sourceProvider');
