/** Injection token, so tests replace the client with one that returns fixed JSON and never calls the model. */
export const MODEL_CLIENT = Symbol('campaign.modelClient');

/** Plan GĐ5 (Q5, settled 16/12/2026): Claude Opus 5.5 writes, Claude Sonnet 5.5 judges. */
export const writerModel = 'claude-opus-5-5';
export const judgeModel = 'claude-sonnet-5-5';

/** Plan section 9.3: the three providers the admin can route a task to. */
export const modelProviders = ['anthropic', 'openai', 'google'] as const;
export type ModelProvider = (typeof modelProviders)[number];

export type ModelRequest = {
  /** Which task is calling (`script_write`, later `chat_reply`…); written to `ai_calls`. */
  task: string;
  /** The brand the call is for, when there is one; written to `ai_calls`. */
  brandId: string | null;
  provider: ModelProvider;
  model: string;
  /** Stable text: role, rules and knowledge. Cached, so it must not carry anything that changes per post. */
  system: string;
  /** This post: facts, plan, story. */
  prompt: string;
  /** JSON Schema of the answer (structured outputs). Every object needs `additionalProperties: false`. */
  schema: Record<string, unknown>;
  maxTokens: number;
  effort: 'low' | 'medium' | 'high';
};

export type ModelUsage = {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costMicroUsd: number;
  latencyMs: number;
};

export type ModelReply = { data: unknown; usage: ModelUsage };

export interface ModelClient {
  /** False when the server has no key for that provider; callers then use the template. */
  readyFor(provider: ModelProvider): boolean;
  complete(request: ModelRequest): Promise<ModelReply>;
}

/** A model answer that cannot be used. Carries what the call cost, so the failed attempt still records it. */
export class ModelWriteError extends Error {
  constructor(message: string, readonly usage?: ModelUsage) {
    super(message);
  }
}

/** Micro-USD per token, which equals USD per million tokens. */
export type ModelPrice = { input: number; output: number; cacheRead: number; cacheWrite: number };

/**
 * Prices used when the database has none (Anthropic first-party, 16/12/2026; cache writes are 1.25 times input on the
 * 5-minute cache). The live table is `ai_model_prices`, edited in Settings.
 */
export const defaultPrices: Record<string, ModelPrice> = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-opus-4-8': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
};

/**
 * Cost of one call. A model missing from the table (a fallback the API chose, a price nobody entered yet) is costed at
 * the highest price in the table, field by field, so the number shown is never lower than what was spent.
 */
export function costMicroUsd(
  model: string,
  tokens: Pick<ModelUsage, 'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWriteTokens'>,
  table: Record<string, ModelPrice> = defaultPrices,
) {
  const all = Object.values(table);
  const top = (field: keyof ModelPrice) => Math.max(0, ...all.map((price) => price[field]));
  const price = table[model] ?? { input: top('input'), output: top('output'), cacheRead: top('cacheRead'), cacheWrite: top('cacheWrite') };
  return Math.ceil(
    tokens.inputTokens * price.input + tokens.outputTokens * price.output +
    tokens.cacheReadTokens * price.cacheRead + tokens.cacheWriteTokens * price.cacheWrite,
  );
}
