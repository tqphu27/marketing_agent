import { PlanScreen } from '@/features/assistant/screens';

export default async function Page({ searchParams }: { searchParams: Promise<{ brand?: string }> }) {
  return <PlanScreen brand={(await searchParams).brand} />;
}
