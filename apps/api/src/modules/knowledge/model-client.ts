import type { WebSource } from './web-search';

/** Injection token, so tests replace the client with one that returns fixed JSON and never calls the model. */
export const MODEL_CLIENT = Symbol('campaign.modelClient');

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
  /** From `buildPrompt`: which instructions and context blocks made this prompt; written to `ai_calls`. */
  promptVersion?: string;
  contextReads?: string[];
  /** Photos and PDFs the model reads with the prompt (the chat's attachment reading). Not stored in `ai_calls`. */
  files?: { mime: string; data: Buffer }[];
  /** Lets the provider search the web while it answers (design 6.2). `maxUses` is a ceiling; Gemini has no such setting and only reads it in the prompt. */
  search?: { maxUses: number; blockedDomains?: readonly string[] };
};

export type ModelUsage = {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Searches included. */
  costMicroUsd: number;
  latencyMs: number;
  /** Web searches the provider ran inside the call. */
  searchCalls?: number;
};

export type ModelReply = { data: unknown; usage: ModelUsage; /** Pages the search used; only with `search`. */ sources?: WebSource[] };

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

/** The brand's plan has no model allowance left. Trying again changes nothing until it is given more. */
export class AllowanceError extends ModelWriteError {
  constructor() {
    super('Thương hiệu đã hết hạn mức của gói.');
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

/** Injection token for the chat's tool loop (plan 10, step 6a); tests replace it with a scripted model. */
export const CHAT_MODEL = Symbol('campaign.chatModel');

/** A tool the chat may call. `run` checks its own input; the model never chooses the brand or the user. */
export type ChatTool = {
  name: string;
  description: string;
  /** JSON Schema of the input, strict: every field required, optional ones nullable, no extra fields. */
  inputSchema: Record<string, unknown>;
  run(input: unknown): Promise<unknown>;
};

export type ConverseRequest = Omit<ModelRequest, 'prompt' | 'schema'> & {
  /** What changes by brand and by turn; sent after `system`, which stays byte for byte the same and is cached on its own. */
  context?: string;
  /** Summary included in the context, available separately to administrators. */
  memorySummary?: string | null;
  /** Earlier turns, oldest first, ending with the owner's new message. */
  messages: { role: 'user' | 'assistant'; text: string }[];
  tools: ChatTool[];
  maxSteps: number;
  /** The reply as it is written. `null` starts a new step: text before it was not the final answer. */
  onText?: (delta: string | null) => void;
};

export type ConverseReply = { text: string; usage: ModelUsage; toolCalls: { name: string; ok: boolean }[] };

export interface ChatModel {
  readyFor(provider: ModelProvider): boolean;
  converse(request: ConverseRequest): Promise<ConverseReply>;
}
