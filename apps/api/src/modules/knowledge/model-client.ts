import Anthropic from '@anthropic-ai/sdk';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { CONFIG, type Config } from '../../core/config';

/** Injection token, so tests replace the client with one that returns fixed JSON and never calls the model. */
export const MODEL_CLIENT = Symbol('campaign.modelClient');

/** Plan GĐ5 (Q5, settled 16/12/2026): Claude Opus 5.5 writes, Claude Sonnet 5.5 judges. */
export const writerModel = 'claude-opus-5-5';
export const judgeModel = 'claude-sonnet-5-5';

export type ModelRequest = {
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
  /** False when the server has no key; callers then use the template. */
  readonly ready: boolean;
  complete(request: ModelRequest): Promise<ModelReply>;
}

/** A model answer that cannot be used. Carries what the call cost, so the failed attempt still records it. */
export class ModelWriteError extends Error {
  constructor(message: string, readonly usage?: ModelUsage) {
    super(message);
  }
}

/**
 * Micro-USD per token, which equals USD per million tokens (Anthropic first-party prices, 16/12/2026). Cache writes
 * cost 1.25 times input on the 5-minute cache. A model not listed (a fallback the API chose) is costed at the highest
 * listed price, so the number shown is never lower than what was spent.
 */
const prices: Record<string, { input: number; output: number; cacheRead: number }> = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1 },
  'claude-opus-4-8': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2 },
};
const highest = { input: 5, output: 25, cacheRead: 0.5 };

export function costMicroUsd(model: string, tokens: Pick<ModelUsage, 'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWriteTokens'>) {
  const price = prices[model] ?? highest;
  return Math.ceil(
    tokens.inputTokens * price.input + tokens.outputTokens * price.output +
    tokens.cacheReadTokens * price.cacheRead + tokens.cacheWriteTokens * price.input * 1.25,
  );
}

@Injectable()
export class AnthropicModelClient implements ModelClient {
  private readonly logger = new Logger('ModelClient');
  private readonly client: Anthropic | null;

  constructor(@Inject(CONFIG) config: Config) {
    this.client = config.ANTHROPIC_API_KEY ? new Anthropic({ apiKey: config.ANTHROPIC_API_KEY, timeout: 120_000 }) : null;
  }

  get ready() {
    return this.client !== null;
  }

  async complete(request: ModelRequest): Promise<ModelReply> {
    if (!this.client) throw new ModelWriteError('Máy chủ chưa có khoá ANTHROPIC_API_KEY.');
    const started = Date.now();
    // A declined request is re-run on the fallback model the API picks, inside the same call.
    const response = await this.client.beta.messages.create({
      model: request.model,
      max_tokens: request.maxTokens,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: request.prompt }],
      output_config: { effort: request.effort, format: { type: 'json_schema', schema: request.schema } },
    });
    const tokens = {
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
      cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
      cacheWriteTokens: response.usage.cache_creation_input_tokens ?? 0,
    };
    const usage: ModelUsage = { model: response.model, ...tokens, costMicroUsd: costMicroUsd(response.model, tokens), latencyMs: Date.now() - started };
    if (response.stop_reason === 'refusal') throw new ModelWriteError('Mô hình từ chối viết bài này.', usage);
    if (response.stop_reason === 'max_tokens') throw new ModelWriteError('Bài viết bị cắt giữa chừng vì vượt giới hạn độ dài.', usage);
    const text = response.content.flatMap((block) => block.type === 'text' ? [block.text] : []).join('');
    try {
      return { data: JSON.parse(text), usage };
    } catch {
      this.logger.warn(`JSON không hợp lệ từ ${response.model} (${text.length} ký tự).`);
      throw new ModelWriteError('Mô hình trả về JSON không hợp lệ.', usage);
    }
  }
}
