import { PlansScreen } from '@/features/assistant/plans';

export default async function Page({ searchParams }: { searchParams: Promise<{ brand?: string }> }) {
  return <PlansScreen brand={(await searchParams).brand} />;
}
