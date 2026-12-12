import { assistantThreadSchema, type AssistantThread } from '@campaign/shared';
import { api } from '@/lib/api';

/**
 * The first load takes the newest page; every poll after that asks only for what changed since `syncedAt`
 * and merges it in (new messages appended, changed cards replaced in place). The server overlaps the window,
 * so merging is by id.
 */
export async function syncThread(path: string, previous: AssistantThread | undefined, signal: AbortSignal) {
  if (!previous) return api(path, { schema: assistantThreadSchema, signal });
  const delta = await api(`${path}?after=${encodeURIComponent(previous.syncedAt)}`, { schema: assistantThreadSchema, signal });
  return merge(previous, delta, 'append');
}

export async function loadOlder(path: string, current: AssistantThread) {
  const oldest = current.messages[0]?.createdAt;
  if (!oldest) return { ...current, hasOlder: false };
  const page = await api(`${path}?before=${encodeURIComponent(oldest)}`, { schema: assistantThreadSchema });
  return { ...merge(current, page, 'prepend'), hasOlder: page.hasOlder, syncedAt: current.syncedAt };
}

function merge(current: AssistantThread, incoming: AssistantThread, side: 'append' | 'prepend'): AssistantThread {
  const changed = new Map(incoming.cards.map((card) => [card.id, card]));
  const known = new Set(current.messages.map((message) => message.id));
  const updated = current.messages.map((message) => {
    const replacement = incoming.messages.find((item) => item.id === message.id);
    if (replacement) return replacement;
    return message.card && changed.has(message.card.id) ? { ...message, card: changed.get(message.card.id)! } : message;
  });
  const fresh = incoming.messages.filter((message) => !known.has(message.id));
  const messages = side === 'append' ? [...updated, ...fresh] : [...fresh, ...updated];
  messages.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return { ...incoming, messages, cards: [], hasOlder: side === 'append' ? current.hasOlder : incoming.hasOlder };
}
