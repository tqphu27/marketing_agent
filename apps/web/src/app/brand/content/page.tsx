import { ContentScreen } from '@/features/assistant/screens';

export default async function Page({ searchParams }: { searchParams: Promise<{ brand?: string }> }) {
  return <ContentScreen brand={(await searchParams).brand} />;
}
