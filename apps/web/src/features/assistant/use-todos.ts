'use client';

import { assistantTodoSchema } from '@campaign/shared';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from '@/lib/api';

const todosSchema = z.object({ data: z.array(assistantTodoSchema), total: z.number() });

/** The five most urgent pending cards, shared by the side panel and the sidebar counter. */
export function useTodoPreview(brandId: string | undefined) {
  const path = `/brands/${brandId}/todos`;
  return useQuery({
    queryKey: [path, 'panel'], enabled: Boolean(brandId), refetchInterval: 20000,
    queryFn: ({ signal }) => api(`${path}?limit=5`, { schema: todosSchema, signal }),
  });
}
