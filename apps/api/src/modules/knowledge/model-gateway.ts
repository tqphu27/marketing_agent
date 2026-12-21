import Anthropic from '@anthropic-ai/sdk';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { CONFIG, type Config } from '../../core/config';
import { remainingModelAllowance, writesFromAllowance } from './model-allowance';
import { callScope } from './call-scope';
import { Database } from '../../core/database';
import {
  costMicroUsd, defaultPrices, ModelWriteError,
  type ChatModel, type ConverseReply, type ConverseRequest,
  type ModelClient, type ModelPrice, type ModelProvider, type ModelReply, type ModelRequest, type ModelUsage,
} from './model-client';

/** Tokens a provider reported; the gateway prices them. */
type Tokens = Pick<ModelUsage, 'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWriteTokens'>;

/** What an adapter returns: the parsed answer, or the reason it cannot be used, plus what the call used. */
export type AdapterReply = { model: string; tokens: Tokens } & ({ data: unknown } | { failure: string });

export interface ModelAdapter {
  readonly ready: boolean;
  complete(request: ModelRequest): Promise<AdapterReply>;
}

const timeoutMs = 120_000;

/** The AI SDK ships as ES modules only, and this API is CommonJS, so it is loaded on first use. */
const loadAiSdk = async () => {
  const [ai, openai, google] = await Promise.all([import('ai'), import('@ai-sdk/openai'), import('@ai-sdk/google')]);
  return { ai, openai, google };
};
type AiSdk = Awaited<ReturnType<typeof loadAiSdk>>;
/** The chat also reaches Claude through the AI SDK, so one tool loop serves all three providers. */
const loadChatSdk = async () => {
  const [sdk, anthropic] = await Promise.all([loadAiSdk(), import('@ai-sdk/anthropic')]);
  return { sdk, anthropic };
};
type ProviderOptions = Record<string, Record<string, string | boolean | Record<string, string>>>;
const noTokens: Tokens = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

/**
 * Anthropic through its own SDK, because the gateway relies on two things the AI SDK does not pass through: the
 * server-side fallback when a request is declined, and `cache_control` on the system block.
 */
class AnthropicAdapter implements ModelAdapter {
  private readonly client: Anthropic | null;

  constructor(apiKey: string | undefined) {
    this.client = apiKey ? new Anthropic({ apiKey, timeout: timeoutMs }) : null;
  }

  get ready() {
    return this.client !== null;
  }

  async complete(request: ModelRequest): Promise<AdapterReply> {
    if (!this.client) throw new ModelWriteError('Máy chủ chưa có khoá ANTHROPIC_API_KEY.');
    // A declined request is re-run on the fallback model the API picks, inside the same call.
    const response = await this.client.beta.messages.create({
      model: request.model,
      max_tokens: request.maxTokens,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: [
        ...(request.files ?? []).map((file) => file.mime === 'application/pdf'
          ? { type: 'document' as const, source: { type: 'base64' as const, media_type: 'application/pdf' as const, data: file.data.toString('base64') } }
          : { type: 'image' as const, source: { type: 'base64' as const, media_type: file.mime as 'image/jpeg' | 'image/png' | 'image/webp', data: file.data.toString('base64') } }),
        { type: 'text' as const, text: request.prompt },
      ] }],
      output_config: { effort: request.effort, format: { type: 'json_schema', schema: request.schema } },
    });
    const tokens: Tokens = {
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
      cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
      cacheWriteTokens: response.usage.cache_creation_input_tokens ?? 0,
    };
    const model = response.model;
    if (response.stop_reason === 'refusal') return { model, tokens, failure: 'Mô hình từ chối viết bài này.' };
    if (response.stop_reason === 'max_tokens') return { model, tokens, failure: 'Bài viết bị cắt giữa chừng vì vượt giới hạn độ dài.' };
    const text = response.content.flatMap((block) => block.type === 'text' ? [block.text] : []).join('');
    try {
      return { model, tokens, data: JSON.parse(text) };
    } catch {
      return { model, tokens, failure: 'Mô hình trả về JSON không hợp lệ.' };
    }
  }
}

/**
 * OpenAI and Gemini through the Vercel AI SDK. Their prompt cache is automatic; nothing is stored on their side
 * (`store: false` for OpenAI; Gemini's generateContent keeps no conversation).
 */
class AiSdkAdapter implements ModelAdapter {
  private sdk: Promise<AiSdk> | null = null;

  constructor(private readonly provider: 'openai' | 'google', private readonly apiKey: string | undefined) {}

  get ready() {
    return this.apiKey !== undefined;
  }

  private modelOf(sdk: AiSdk, apiKey: string, id: string) {
    if (this.provider === 'openai') return sdk.openai.createOpenAI({ apiKey }).responses(id);
    return sdk.google.createGoogle({ apiKey })(id);
  }

  private providerOptions(request: ModelRequest): ProviderOptions {
    if (this.provider === 'openai') return { openai: { store: false, reasoningEffort: request.effort } };
    return { google: { thinkingConfig: { thinkingLevel: request.effort === 'low' ? 'minimal' : request.effort } } };
  }

  async complete(request: ModelRequest): Promise<AdapterReply> {
    if (!this.apiKey) throw new ModelWriteError(`Máy chủ chưa có khoá cho ${this.provider}.`);
    this.sdk ??= loadAiSdk();
    const sdk = await this.sdk;
    const { generateText, jsonSchema, NoObjectGeneratedError, Output } = sdk.ai;
    try {
      const result = await generateText({
        model: this.modelOf(sdk, this.apiKey, request.model),
        system: request.system,
        ...(request.files?.length
          ? { messages: [{ role: 'user' as const, content: [
            ...request.files.map((file) => ({ type: 'file' as const, data: file.data, mediaType: file.mime })),
            { type: 'text' as const, text: request.prompt },
          ] }] }
          : { prompt: request.prompt }),
        output: Output.object({ schema: jsonSchema(request.schema) }),
        maxOutputTokens: request.maxTokens,
        maxRetries: 2,
        abortSignal: AbortSignal.timeout(timeoutMs),
        providerOptions: this.providerOptions(request),
      });
      const tokens = tokensOf(result.usage);
      const model = result.response.modelId || request.model;
      if (result.finishReason === 'content-filter') return { model, tokens, failure: 'Mô hình từ chối viết bài này.' };
      if (result.finishReason === 'length') return { model, tokens, failure: 'Bài viết bị cắt giữa chừng vì vượt giới hạn độ dài.' };
      return { model, tokens, data: result.output };
    } catch (error) {
      if (NoObjectGeneratedError.isInstance(error)) {
        const failure = error.finishReason === 'length'
          ? 'Bài viết bị cắt giữa chừng vì vượt giới hạn độ dài.'
          : error.finishReason === 'content-filter' ? 'Mô hình từ chối viết bài này.' : 'Mô hình trả về JSON không hợp lệ.';
        return { model: error.response?.modelId || request.model, tokens: tokensOf(error.usage), failure };
      }
      throw error;
    }
  }
}

function tokensOf(usage: {
  inputTokens?: number; outputTokens?: number;
  inputTokenDetails?: { noCacheTokens?: number; cacheReadTokens?: number; cacheWriteTokens?: number };
} | undefined): Tokens {
  if (!usage) return noTokens;
  const cacheReadTokens = usage.inputTokenDetails?.cacheReadTokens ?? 0;
  const cacheWriteTokens = usage.inputTokenDetails?.cacheWriteTokens ?? 0;
  // The AI SDK counts cached tokens inside inputTokens; the gateway prices them apart.
  const inputTokens = usage.inputTokenDetails?.noCacheTokens ?? Math.max(0, (usage.inputTokens ?? 0) - cacheReadTokens - cacheWriteTokens);
  return { inputTokens, outputTokens: usage.outputTokens ?? 0, cacheReadTokens, cacheWriteTokens };
}

/** Effort and storage per provider: OpenAI stores nothing (`store: false`), Gemini keeps no conversation anyway. */
function providerOptionsOf(request: Pick<ModelRequest, 'provider' | 'effort'>): ProviderOptions {
  if (request.provider === 'openai') return { openai: { store: false, reasoningEffort: request.effort } };
  if (request.provider === 'google') return { google: { thinkingConfig: { thinkingLevel: request.effort === 'low' ? 'minimal' : request.effort } } };
  return {};
}

/**
 * The one place the API calls a language model (plan section 9.3). Picks the provider's adapter, prices the call from
 * `ai_model_prices`, and writes every call, failed ones included, to `ai_calls`.
 */
@Injectable()
export class ModelGateway implements ModelClient, ChatModel {
  private readonly logger = new Logger('ModelGateway');
  /** Public so tests can swap one provider for a stub without touching the network. */
  readonly adapters: Record<ModelProvider, ModelAdapter>;
  private prices: { table: Record<string, ModelPrice>; loadedAt: number } | null = null;

  constructor(@Inject(CONFIG) config: Config, private readonly database: Database) {
    this.keys = { anthropic: config.ANTHROPIC_API_KEY, openai: config.OPENAI_API_KEY, google: config.GOOGLE_GENERATIVE_AI_API_KEY };
    this.adapters = {
      anthropic: new AnthropicAdapter(config.ANTHROPIC_API_KEY),
      openai: new AiSdkAdapter('openai', config.OPENAI_API_KEY),
      google: new AiSdkAdapter('google', config.GOOGLE_GENERATIVE_AI_API_KEY),
    };
  }

  readyFor(provider: ModelProvider) {
    return this.adapters[provider].ready;
  }

  private keys: Record<ModelProvider, string | undefined>;
  private chatSdk: ReturnType<typeof loadChatSdk> | null = null;

  /**
   * The chat's tool loop (plan 10, step 6a), on all three providers through the AI SDK: the loop, tool calls and replays
   * are the same code whatever the provider. Logged to `ai_calls` as one call with the tokens of every step.
   */
  async converse(request: ConverseRequest): Promise<ConverseReply> {
    const apiKey = this.keys[request.provider];
    if (!apiKey) throw new ModelWriteError(`Máy chủ chưa có khoá cho ${request.provider}.`);
    this.chatSdk ??= loadChatSdk();
    const { sdk, anthropic } = await this.chatSdk;
    const { streamText, isStepCount, jsonSchema, tool } = sdk.ai;
    const model = this.chatModelOf({ sdk, anthropic }, apiKey, request);
    const toolCalls: ConverseReply['toolCalls'] = [];
    const tools = Object.fromEntries(request.tools.map((item) => [item.name, tool({
      description: item.description,
      inputSchema: jsonSchema(item.inputSchema),
      execute: async (input: unknown) => {
        try {
          const result = await item.run(input);
          toolCalls.push({ name: item.name, ok: true });
          return result;
        } catch (error) {
          toolCalls.push({ name: item.name, ok: false });
          return { loi: error instanceof Error ? error.message : 'Không làm được.' };
        }
      },
    })]));
    const { chatMessageId } = callScope();
    const saved = request.task === 'chat_reply' && request.brandId && chatMessageId
      ? await this.database.chatModelContext.create({
        data: {
          brandId: request.brandId, messageId: chatMessageId, memorySummary: request.memorySummary,
          inputs: {
            system: request.system, context: request.context ?? null, messages: request.messages,
            tools: request.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
          } as Prisma.InputJsonValue,
        },
        select: { id: true },
      }).catch((error: unknown) => {
        this.logger.error(`Không ghi được ngữ cảnh chat: ${error instanceof Error ? error.message : String(error)}`);
        return null;
      })
      : null;
    let firstTextMs: number | null = null;
    const started = Date.now();
    const base = { task: request.task, brandId: request.brandId, provider: request.provider, promptVersion: request.promptVersion, contextReads: request.contextReads };
    try {
      const stream = streamText({
        model,
        // Reported through the stream's error part below; the default would also print it.
        onError: () => undefined,
        allowSystemInMessages: true,
        messages: [
          // Cached on Anthropic in two parts: the instructions for every turn, the brand's state for the steps of this one.
          // OpenAI and Gemini cache a repeated prefix on their own.
          ...[request.system, request.context].filter((text): text is string => Boolean(text)).map((content) => ({
            role: 'system' as const, content, providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' as const } } },
          })),
          ...request.messages.map((message) => ({ role: message.role, content: message.text })),
        ],
        tools,
        stopWhen: isStepCount(request.maxSteps),
        maxOutputTokens: request.maxTokens,
        maxRetries: 2,
        abortSignal: AbortSignal.timeout(timeoutMs),
        providerOptions: providerOptionsOf(request),
      });
      for await (const part of stream.fullStream) {
        if (part.type === 'start-step') request.onText?.(null);
        else if (part.type === 'text-delta') {
          if (part.text.trim()) firstTextMs ??= Date.now() - started;
          request.onText?.(part.text);
        }
        else if (part.type === 'error') throw part.error instanceof Error ? part.error : new Error(String(part.error));
        else if (part.type === 'abort') throw new Error('Quá thời gian chờ mô hình.');
      }
      const result = { totalUsage: await stream.totalUsage, response: await stream.response, finishReason: await stream.finishReason, text: await stream.text };
      const tokens = tokensOf(result.totalUsage);
      const modelId = result.response.modelId || request.model;
      const cost = costMicroUsd(modelId, tokens, await this.priceTable());
      const usage: ModelUsage = { model: modelId, ...tokens, costMicroUsd: cost, latencyMs: Date.now() - started };
      const failure = result.finishReason === 'content-filter' ? 'Mô hình từ chối trả lời.'
        : result.finishReason === 'length' ? 'Câu trả lời bị cắt giữa chừng.'
          : result.text.trim() ? null : 'Mô hình không trả lời bằng chữ.';
      await this.log({ ...base, model: request.model } as ModelRequest, failure ? { model: modelId, tokens, failure } : { model: modelId, tokens, data: null }, cost, usage.latencyMs);
      if (failure) throw new ModelWriteError(failure, usage);
      return { text: result.text.trim(), usage, toolCalls };
    } catch (error) {
      if (error instanceof ModelWriteError) throw error;
      const detail = error instanceof Error ? error.message : String(error);
      await this.log({ ...base, model: request.model } as ModelRequest, { model: request.model, tokens: noTokens, failure: detail }, 0, Date.now() - started);
      throw new ModelWriteError(`Gọi mô hình không thành công: ${detail}`);
    } finally {
      if (saved && firstTextMs !== null) {
        await this.database.chatModelContext.update({ where: { id: saved.id }, data: { firstTextMs } }).catch((error: unknown) => {
          this.logger.error(`Không ghi được thời gian tới chữ đầu tiên: ${error instanceof Error ? error.message : String(error)}`);
        });
      }
    }
  }

  /** Apart so a check can swap in the SDK's mock model. */
  protected chatModelOf({ sdk, anthropic }: Awaited<ReturnType<typeof loadChatSdk>>, apiKey: string, request: Pick<ConverseRequest, 'provider' | 'model'>): Parameters<AiSdk['ai']['streamText']>[0]['model'] {
    if (request.provider === 'anthropic') return anthropic.createAnthropic({ apiKey })(request.model);
    if (request.provider === 'openai') return sdk.openai.createOpenAI({ apiKey }).responses(request.model);
    return sdk.google.createGoogle({ apiKey })(request.model);
  }

  /** Prices from the database, read at most once a minute; the built-in table when the database has none. */
  private async priceTable() {
    if (this.prices && Date.now() - this.prices.loadedAt < 60_000) return this.prices.table;
    const rows = await this.database.aiModelPrice.findMany();
    const table = rows.length === 0 ? defaultPrices : Object.fromEntries(rows.map((row) => [row.model, {
      input: Number(row.input), output: Number(row.output), cacheRead: Number(row.cacheRead), cacheWrite: Number(row.cacheWrite),
    }]));
    this.prices = { table, loadedAt: Date.now() };
    return table;
  }

  async complete(request: ModelRequest): Promise<ModelReply> {
    if (request.brandId && writesFromAllowance(request.task) && await remainingModelAllowance(this.database, request.brandId) <= 0) {
      throw new ModelWriteError('Thương hiệu đã hết hạn mức của gói.');
    }
    const started = Date.now();
    let reply: AdapterReply;
    try {
      reply = await this.adapters[request.provider].complete(request);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      await this.log(request, { model: request.model, tokens: noTokens, failure: detail }, 0, Date.now() - started);
      if (error instanceof ModelWriteError) throw error;
      throw new ModelWriteError(`Gọi mô hình không thành công: ${detail}`);
    }
    const latencyMs = Date.now() - started;
    const cost = costMicroUsd(reply.model, reply.tokens, await this.priceTable());
    const usage: ModelUsage = { model: reply.model, ...reply.tokens, costMicroUsd: cost, latencyMs };
    await this.log(request, reply, cost, latencyMs);
    if ('failure' in reply) throw new ModelWriteError(reply.failure, usage);
    return { data: reply.data, usage };
  }

  /** A failed log write must not lose the model's answer, which already cost money. */
  private async log(request: ModelRequest, reply: AdapterReply, costMicroUsd: number, latencyMs: number) {
    try {
      await this.database.aiCall.create({
        data: {
          task: request.task, brandId: request.brandId, provider: request.provider, model: reply.model,
          status: 'failure' in reply ? 'error' : 'ok', detail: 'failure' in reply ? reply.failure.slice(0, 500) : null,
          promptVersion: request.promptVersion ?? null, contextReads: request.contextReads ?? [],
          ...reply.tokens, costMicroUsd, latencyMs,
          jobRunId: callScope().jobRunId ?? null, chatMessageId: callScope().chatMessageId ?? null,
        },
      });
    } catch (error) {
      this.logger.error(`Không ghi được ai_calls: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
