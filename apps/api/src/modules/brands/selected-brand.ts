import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';

/** Header the web sends with every call: the brand the user is working on. Read by BrandsService.requireMembership. */
export const BRAND_HEADER = 'x-brand-id';

const storage = new AsyncLocalStorage<{ brandId: string | null }>();
const brandIdSchema = z.uuid();

/** Express middleware: keeps the chosen brand for the rest of the request. A malformed id is refused here. */
export function selectedBrandMiddleware(request: Request & { requestId?: string }, response: Response, next: NextFunction) {
  const raw = request.header(BRAND_HEADER)?.trim();
  if (raw && !brandIdSchema.safeParse(raw).success) {
    // Runs before Nest's filters, so it answers in the same error shape itself.
    response.status(400).json({ error: { code: 'INVALID_BRAND', message: 'Thương hiệu đã chọn không hợp lệ.', details: null, requestId: request.requestId } });
    return;
  }
  storage.run({ brandId: raw || null }, () => next());
}

/** The brand chosen for this request, or null when none was sent (or outside a request). */
export function selectedBrandId() {
  return storage.getStore()?.brandId ?? null;
}
