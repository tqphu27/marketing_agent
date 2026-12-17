import { BrandDashboard } from '@/features/brand/campaigns';
import { AssistantHome } from '@/features/assistant/chat';
import { creatorMarket } from '@/lib/features';

export default async function Page({ searchParams }: { searchParams: Promise<{ card?: string; brand?: string }> }) {
  if (creatorMarket) return <BrandDashboard />;
  const { card, brand } = await searchParams;
  return <AssistantHome focusCard={card} brand={brand} />;
}
