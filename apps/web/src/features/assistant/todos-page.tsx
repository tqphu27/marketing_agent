'use client';

import { assistantTodoSchema } from '@campaign/shared';
import Link from 'next/link';
import { z } from 'zod';
import { Empty, LinkButton, Load, PageHeader } from '@/components/ui';
import { BrandFilter, BrandTag, useBrandQueries, useBrandScope } from '@/features/brand/brand-switch';
import { DueChip, groupByDue, useMinute } from './due';

const todosSchema = z.object({ data: z.array(assistantTodoSchema), total: z.number() });

/** Every card waiting for the owner, across all their brands unless filtered to one. */
export function TodosPage({ brand }: { brand?: string }) {
  const scope = useBrandScope(brand);
  const now = useMinute();
  const todos = useBrandQueries(scope.ids, (id) => `/brands/${id}/todos`, todosSchema, { refetchInterval: 20000, key: 'page', query: '?limit=100' });
  const items = todos.results.flatMap(({ brandId, data }) => data.data.map((todo) => ({ ...todo, brandId })))
    .sort((a, b) => (a.dueAt ?? a.expiresAt).localeCompare(b.dueAt ?? b.expiresAt));
  return <>
    <PageHeader title="Cần bạn làm" compact action={<BrandFilter brands={scope.brands} value={scope.selected?.id ?? null} onChange={scope.setBrand} />} />
    <Load loading={scope.list.isLoading || todos.isLoading} error={scope.list.error ?? todos.error} retry={todos.refetch}>
      {items.length ? groupByDue(items, now).map(({ group, label, items: rows }) => <section key={group} className="ai-todo-section" data-group={group}>
        <h2>{label}<span>{rows.length}</span></h2>
        <ul className="ai-todo-list">{rows.map((todo) => <li key={todo.cardId}>
          <div>
            {scope.tagged && <BrandTag name={scope.nameOf(todo.brandId)} />}
            <strong>{todo.title}</strong>{todo.context && <span>{todo.context}</span>}{todo.dueAt && <DueChip at={todo.dueAt} />}
          </div>
          <Link className="ui-button ui-secondary inline-flex min-h-9 items-center rounded-md border px-3.5 text-sm font-medium" href={`/brand?brand=${todo.brandId}&card=${todo.cardId}`}>{todo.actionLabel}</Link>
        </li>)}</ul>
      </section>) : !todos.isLoading && <Empty text="Không có việc nào cần bạn. Hệ thống đang làm tiếp." action={<LinkButton href="/brand">Mở chat</LinkButton>} />}
    </Load>
  </>;
}
