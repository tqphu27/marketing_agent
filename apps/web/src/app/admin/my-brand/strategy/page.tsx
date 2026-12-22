import { StrategyScreen } from '@/features/brand/strategy-screen';

export default async function Page({ searchParams }: { searchParams: Promise<{ brand?: string }> }) {
  return <StrategyScreen brand={(await searchParams).brand} staff />;
}
