import type { Metadata } from 'next';
import { MarketLanding } from '@/features/landing/market-landing';
import { TeamLanding } from '@/features/landing/team-landing';
import { creatorMarket } from '@/lib/features';

export const metadata: Metadata = { alternates: { canonical: '/' } };

export default function Landing() {
  return creatorMarket ? <MarketLanding /> : <TeamLanding />;
}
