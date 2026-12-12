import { MarketGate } from '@/components/market-gate';

export default function Layout({ children }: { children: React.ReactNode }) {
  return <MarketGate>{children}</MarketGate>;
}
