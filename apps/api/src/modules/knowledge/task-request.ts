import type { AiRouteValue, AiTaskKey } from '@campaign/shared';
import type { BuiltPrompt } from './context-builder';
import type { ModelClient } from './model-client';

/**
 * One question to a model, apart from who answers it: the server's own call, or an outside app over MCP. `read` holds
 * every check on the answer, so both go through the same ones; it throws when the answer has the wrong shape.
 */
export type TaskRequest<T> = { task: AiTaskKey; built: BuiltPrompt; schema: Record<string, unknown>; maxTokens: number; read(data: unknown): T };

/** The server's own call. */
export async function askModel<T>(client: ModelClient, route: AiRouteValue, brandId: string, { task, built, schema, maxTokens, read }: TaskRequest<T>): Promise<T> {
  const { data } = await client.complete({
    task, brandId, provider: route.provider, model: route.model, system: built.system, prompt: built.prompt,
    schema, maxTokens, effort: route.effort, promptVersion: built.promptVersion, contextReads: built.reads,
  });
  return read(data);
}
