import type { ClientError } from '@campaign/shared';

const sent = new Set<string>();

/** Tells the API that the page broke. Only the kind of error and where in the code: no message, no page content. */
export function reportError(error: unknown) {
  if (!(error instanceof Error)) return;
  // The stack starts by repeating the message, which stays in the browser.
  const at = error.message ? (error.stack ?? '').indexOf(error.message) : -1;
  const stack = (at >= 0 ? error.stack!.slice(at + error.message.length) : error.stack ?? '').slice(0, 8_000);
  const key = `${error.name}${stack.slice(0, 200)}`;
  if (sent.has(key) || sent.size >= 10) return;
  sent.add(key);
  const body: ClientError = { name: error.name.slice(0, 80), stack, path: window.location.pathname.slice(0, 500) };
  void fetch('/api/v1/client-errors', {
    method: 'POST', credentials: 'omit', keepalive: true,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }).catch(() => undefined);
}
