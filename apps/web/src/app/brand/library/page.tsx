import { LibraryScreen } from '@/features/assistant/screens';

export default async function Page({ searchParams }: { searchParams: Promise<{ brand?: string }> }) {
  return <LibraryScreen brand={(await searchParams).brand} />;
}
