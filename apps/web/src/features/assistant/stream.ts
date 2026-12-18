import { assistantEventSchema, errorResponseSchema, type AssistantChatInput, type AssistantMessage } from '@campaign/shared';

export type StreamHandlers = {
  onUser: (message: AssistantMessage) => void;
  onText: (delta: string) => void;
  /** The text shown so far is being written again. */
  onReset: () => void;
  onDone: (message: AssistantMessage) => void;
};

/** POST /brands/:id/chat answers with server-sent events; events are parsed as they arrive. */
export async function streamChat(brandId: string, input: AssistantChatInput, handlers: StreamHandlers, signal: AbortSignal) {
  const response = await fetch(`/api/v1/brands/${brandId}/chat`, {
    method: 'POST', credentials: 'same-origin', signal,
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' }, body: JSON.stringify(input),
  });
  if (!response.ok || !response.body) {
    const parsed = errorResponseSchema.safeParse(await response.json().catch(() => null));
    throw new Error(parsed.success ? parsed.data.error.message : 'Không gửi được. Thử lại.');
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += value;
    let end = buffer.indexOf('\n\n');
    while (end !== -1) {
      const raw = buffer.slice(0, end).replace(/^data: /, '');
      buffer = buffer.slice(end + 2);
      const event = assistantEventSchema.safeParse(JSON.parse(raw));
      if (event.success) {
        if (event.data.type === 'user') handlers.onUser(event.data.message);
        else if (event.data.type === 'text') handlers.onText(event.data.delta);
        else if (event.data.type === 'reset') handlers.onReset();
        else if (event.data.type === 'done') handlers.onDone(event.data.message);
        else throw new Error(event.data.message);
      }
      end = buffer.indexOf('\n\n');
    }
  }
}
