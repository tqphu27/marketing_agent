import type { AiRouteValue, AiTaskKey } from '@campaign/shared';
import type { BuiltPrompt } from './context-builder';
import type { ModelClient } from './model-client';

/**
 * One question to a model, apart from who answers it: the server's own call, or an outside app over MCP. `read` holds
 * every check on the answer, so both go through the same ones; it throws when the answer has the wrong shape.
 */
export type TaskRequest<T> = { task: AiTaskKey; built: BuiltPrompt; schema: Record<string, unknown>; maxTokens: number; /** Web searches the server's own call may run; an outside app has its own tools. */ search?: { maxUses: number; blockedDomains?: readonly string[] }; /** `dropped` receives what the checks left out and why, for whoever wrote the answer. */ read(data: unknown, dropped?: string[]): T };

/** The server's own call, with what it cost. */
export function callModel<T>(client: ModelClient, route: AiRouteValue, brandId: string, { task, built, schema, maxTokens, search }: TaskRequest<T>) {
  return client.complete({
    task, brandId, provider: route.provider, model: route.model, system: built.system, prompt: built.prompt,
    schema, maxTokens, effort: route.effort, promptVersion: built.promptVersion, contextReads: built.reads, ...(search && { search }),
  });
}

export async function askModel<T>(client: ModelClient, route: AiRouteValue, brandId: string, request: TaskRequest<T>): Promise<T> {
  return request.read((await callModel(client, route, brandId, request)).data);
}
