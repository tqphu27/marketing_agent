'use client';

import { brandResponseSchema } from '@campaign/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

/**
 * The signed-in member's brand. Shares the cache entry of useApi('/brand/profile', brandResponseSchema),
 * so the cached value is always the full profile; callers pick fields with `select`.
 */
export function useBrand({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ['/brand/profile'], enabled,
    queryFn: ({ signal }) => api('/brand/profile', { schema: brandResponseSchema, signal }),
  });
}

export function useBrandId({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ['/brand/profile'], enabled,
    queryFn: ({ signal }) => api('/brand/profile', { schema: brandResponseSchema, signal }),
    select: (brand) => brand.id,
  });
}
