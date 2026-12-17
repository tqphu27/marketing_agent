import { BillingScreen } from '@/features/assistant/screens';

export default async function Page({ searchParams }: { searchParams: Promise<{ brand?: string }> }) {
  return <BillingScreen brand={(await searchParams).brand} />;
}
