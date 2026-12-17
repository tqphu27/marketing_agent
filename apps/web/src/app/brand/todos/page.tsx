import { TodosPage } from '@/features/assistant/todos-page';

export default async function Page({ searchParams }: { searchParams: Promise<{ brand?: string }> }) {
  return <TodosPage brand={(await searchParams).brand} />;
}
