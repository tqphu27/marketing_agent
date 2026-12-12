'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { meResponseSchema, metaResponseSchema } from '@campaign/shared';
import type { z } from 'zod';
import { api, ApiFailure } from './api';

export function useApi<T>(path: string, schema?: z.ZodType<T>, enabled = true) {
  return useQuery({ queryKey: [path], queryFn: ({ signal }) => api(path, { schema, signal }), enabled });
}

export function useSession() {
  return useApi('/auth/me', meResponseSchema);
}

export function useMeta() {
  return useApi('/meta', metaResponseSchema);
}

export function useApiAction<T = unknown>() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (options: { path: string; method?: string; body?: unknown; key?: string }) =>
      api<T>(options.path, { ...options, method: options.method ?? 'POST' }),
    onSuccess: async () => client.invalidateQueries(),
    onError: async (error) => {
      if (error instanceof ApiFailure && error.status === 409) await client.invalidateQueries();
    },
  });
}
