import { AppShell } from '@/components/shell';
import { MarketGate } from '@/components/market-gate';

export default function Layout({ children }: { children: React.ReactNode }) {
  return <MarketGate>
    <link rel="preload" href="/api/v1/auth/me" as="fetch" crossOrigin="anonymous" />
    <AppShell area="creator">{children}</AppShell>
  </MarketGate>;
}
