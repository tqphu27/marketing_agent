import { ResultsScreen } from '@/features/assistant/screens';

export default async function Page({ searchParams }: { searchParams: Promise<{ brand?: string }> }) {
  return <ResultsScreen brand={(await searchParams).brand} />;
}
