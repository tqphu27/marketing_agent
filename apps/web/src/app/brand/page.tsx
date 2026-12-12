import { BrandDashboard } from '@/features/brand/campaigns';
import { AssistantHome } from '@/features/assistant/chat';
import { creatorMarket } from '@/lib/features';

export default async function Page({ searchParams }: { searchParams: Promise<{ card?: string }> }) {
  if (creatorMarket) return <BrandDashboard />;
  const { card } = await searchParams;
  return <AssistantHome focusCard={card} />;
}
