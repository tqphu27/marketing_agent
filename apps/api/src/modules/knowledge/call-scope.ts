import { AsyncLocalStorage } from 'node:async_hooks';

/** What a model call is made for, so `ai_calls` can say what each job step or chat message cost. */
export type CallScope = { jobRunId?: string; chatMessageId?: string; chatBrandId?: string };

const storage = new AsyncLocalStorage<CallScope>();

/** Every model call made inside `run` is logged with these ids. */
export function withCallScope<T>(scope: CallScope, run: () => Promise<T>): Promise<T> {
  return storage.run({ ...storage.getStore(), ...scope }, run);
}

export function callScope(): CallScope {
  return storage.getStore() ?? {};
}
