import { BillingScreen } from '@/features/assistant/screens';

export default async function Page({ searchParams }: { searchParams: Promise<{ brand?: string; order?: string }> }) {
  const { brand, order } = await searchParams;
  return <BillingScreen brand={brand} order={order} />;
}
