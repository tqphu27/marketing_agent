import { errorResponseSchema } from '@campaign/shared';
import type { z } from 'zod';
import { chosenBrandId } from './brand-choice';

export class ApiFailure extends Error {
  constructor(readonly status: number, message: string, readonly code?: string, readonly details?: unknown) {
    super(message);
  }
}

export async function api<T>(path: string, options: { method?: string; body?: unknown; key?: string; schema?: z.ZodType<T>; signal?: AbortSignal } = {}): Promise<T> {
  const brandId = typeof window === 'undefined' ? null : chosenBrandId();
  const response = await fetch(`/api/v1${path}`, {
    method: options.method ?? 'GET',
    credentials: 'same-origin',
    signal: options.signal,
    headers: {
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(options.key ? { 'Idempotency-Key': options.key } : {}),
      ...(brandId ? { 'X-Brand-Id': brandId } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const parsed = errorResponseSchema.safeParse(data);
    throw new ApiFailure(response.status, parsed.success ? parsed.data.error.message : 'Không kết nối được với máy chủ.',
      parsed.success ? parsed.data.error.code : undefined, parsed.success ? parsed.data.error.details : undefined);
  }
  return options.schema ? options.schema.parse(data) : data as T;
}

export function writeApi<T>(method: string, path: string, body?: unknown, key?: string) {
  return api<T>(path, { method, body, key });
}

export async function uploadFile(
  file: File, purpose: import('@campaign/shared').UploadRequest['purpose'], progress: (value: number) => void, signal?: AbortSignal,
) {
  const { uploadResponseSchema, fileResponseSchema } = await import('@campaign/shared');
  const ticket = await api('/files/upload-url', {
    method: 'POST', body: { name: file.name, purpose, size: file.size, mime: file.type }, schema: uploadResponseSchema, signal,
  });
  await new Promise<void>((resolve, reject) => {
    const upload = new XMLHttpRequest();
    upload.open('PUT', ticket.url);
    const abort = () => upload.abort();
    if (signal?.aborted) { reject(signal.reason); return; }
    signal?.addEventListener('abort', abort, { once: true });
    upload.onloadend = () => signal?.removeEventListener('abort', abort);
    upload.onabort = () => reject(new DOMException('Đã huỷ tải tệp.', 'AbortError'));
    upload.setRequestHeader('Content-Type', file.type);
    upload.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) progress(Math.round(event.loaded / event.total * 100));
    });
    upload.onload = () => {
      if (upload.status >= 200 && upload.status < 300) resolve();
      else {
        const parsed = errorResponseSchema.safeParse(safeJson(upload.responseText));
        reject(new Error(parsed.success ? parsed.data.error.message : 'Tải tệp thất bại. Hãy thử lại.'));
      }
    };
    upload.onerror = () => reject(new Error('Không kết nối được để tải tệp. Hãy thử lại.'));
    upload.send(file);
  });
  await api(`/files/${ticket.id}/complete`, { method: 'POST', schema: fileResponseSchema, signal });
  return ticket.id;
}

function safeJson(text: string): unknown {
  try { return JSON.parse(text); } catch { return null; }
}
