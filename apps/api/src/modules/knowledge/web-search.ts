import type { BetaContentBlock } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type { ModelProvider } from './model-client';

/** One page a provider's search used, in the same shape whoever searched. `quote`: the page's words, when the provider gives them. */
export type WebSource = { url: string; title: string | null; quote: string | null };

/** Per search, in micro-USD, for a provider with no row in `ai_tool_prices`: the highest published price (22/12/2026). */
export const highestSearchPrice = 14_000;
/**
 * What the pages of one search add to the prompt, for the check that a run fits the allowance. A guess, not measured:
 * compare with `ai_calls` once searches really run.
 */
export const searchInputTokens = 8_000;

/** Merges what a provider says about the same page; a page with a quote keeps it. */
function merged(rows: WebSource[]) {
  const pages = new Map<string, WebSource>();
  for (const row of rows) {
    if (!/^https?:\/\//.test(row.url)) continue;
    const known = pages.get(row.url);
    pages.set(row.url, { url: row.url, title: known?.title ?? row.title, quote: known?.quote ?? row.quote });
  }
  return [...pages.values()];
}

/** Claude: results sit in `web_search_tool_result` blocks, the words used in the citations of the text. */
export function claudeSources(content: readonly BetaContentBlock[]): WebSource[] {
  return merged(content.flatMap((block): WebSource[] => {
    if (block.type === 'text') return (block.citations ?? []).flatMap((row) => row.type === 'web_search_result_location' ? [{ url: row.url, title: row.title, quote: row.cited_text }] : []);
    // A failed search carries an error in place of the list.
    if (block.type === 'web_search_tool_result' && Array.isArray(block.content)) return block.content.map((row) => ({ url: row.url, title: row.title, quote: null }));
    return [];
  }));
}

/** What the AI SDK returns, as far as it says something about searches. */
type SdkAnswer = {
  sources: readonly { sourceType: string; url?: string; title?: string }[];
  toolResults: readonly { output?: unknown }[];
  providerMetadata: Record<string, unknown> | undefined;
};

/**
 * OpenAI reports one tool result for each action, and only `search` is billed. Gemini reports the queries it ran, and
 * which words of the answer rest on which page, but no words of the page itself.
 */
export function sdkSearch(provider: 'openai' | 'google', { sources, toolResults, providerMetadata }: SdkAnswer): { searches: number; sources: WebSource[] } {
  const pages = merged(sources.flatMap((row) => (row.sourceType === 'url' && row.url ? [{ url: row.url, title: row.title ?? null, quote: null }] : [])));
  if (provider === 'openai') {
    return { searches: toolResults.filter((row) => (row.output as { action?: { type?: string } } | undefined)?.action?.type === 'search').length, sources: pages };
  }
  const grounding = (providerMetadata?.google as { groundingMetadata?: { webSearchQueries?: string[] | null } | null } | undefined)?.groundingMetadata;
  return { searches: grounding?.webSearchQueries?.length ?? 0, sources: pages };
}

/**
 * With a search the answer's shape is asked for in words and checked by the task's own reader: Claude refuses a strict
 * format together with the citations every search carries, and not every Gemini model takes both.
 */
export const jsonOnly = (schema: Record<string, unknown>) => `Sau khi tìm xong, câu trả lời cuối chỉ gồm một đối tượng JSON đúng JSON Schema dưới đây, không có chữ nào trước hoặc sau, không bọc trong khối mã:\n${JSON.stringify(schema)}`;

/** The JSON object in an answer that may have words around it; undefined when there is none. */
export function jsonIn(text: string): unknown {
  const end = text.lastIndexOf('}');
  // Words before the answer may hold a brace of their own, so each opening one is tried.
  for (let start = text.indexOf('{'), tries = 0; start >= 0 && start < end && tries < 20; start = text.indexOf('{', start + 1), tries += 1) {
    try { return JSON.parse(text.slice(start, end + 1)); } catch { /* the next one */ }
  }
  return undefined;
}

/** Providers take bare domains; OpenAI at most a hundred. The rest is still refused when the pages are checked. */
export const blockedFor = (provider: ModelProvider, domains: readonly string[] | undefined) => (domains ?? []).slice(0, provider === 'google' ? 0 : 100);
