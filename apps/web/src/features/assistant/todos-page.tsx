'use client';

import { assistantTodoSchema } from '@campaign/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { z } from 'zod';
import { Empty, LinkButton, Load, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { DueChip, groupByDue, useMinute } from './due';
import { useBrandId } from './use-brand';

export function TodosPage() {
  const brandId = useBrandId();
  const now = useMinute();
  const path = `/brands/${brandId.data}/todos`;
  const todos = useQuery({
    queryKey: [path, 'page'], enabled: Boolean(brandId.data), refetchInterval: 20000,
    queryFn: ({ signal }) => api(`${path}?limit=100`, { schema: z.object({ data: z.array(assistantTodoSchema), total: z.number() }), signal }),
  });
  return <>
    <PageHeader title="Cần bạn làm" compact />
    <Load loading={brandId.isLoading || todos.isLoading} error={brandId.error ?? todos.error} retry={() => void todos.refetch()}>
      {todos.data?.data.length ? groupByDue(todos.data.data, now).map(({ group, label, items }) => <section key={group} className="ai-todo-section" data-group={group}>
        <h2>{label}<span>{items.length}</span></h2>
        <ul className="ai-todo-list">{items.map((todo) => <li key={todo.cardId}>
          <div><strong>{todo.title}</strong>{todo.context && <span>{todo.context}</span>}{todo.dueAt && <DueChip at={todo.dueAt} />}</div>
          <Link className="ui-button ui-secondary inline-flex min-h-9 items-center rounded-md border px-3.5 text-sm font-medium" href={`/brand?card=${todo.cardId}`}>{todo.actionLabel}</Link>
        </li>)}</ul>
      </section>) : <Empty text="Không có việc nào cần bạn. Hệ thống đang làm tiếp." action={<LinkButton href="/brand">Mở chat</LinkButton>} />}
    </Load>
  </>;
}
