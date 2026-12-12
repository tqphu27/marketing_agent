import { notFound } from 'next/navigation';
import { creatorMarket } from '@/lib/features';

/** Wraps routes of the creator marketplace: they answer 404 while the feature flag is off. */
export function MarketGate({ children }: { children: React.ReactNode }) {
  if (!creatorMarket) notFound();
  return children;
}
