'use client';

import { hashKey, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Fragment, useState, useSyncExternalStore, type ReactNode } from 'react';
import { chosenBrandId, subscribeBrandChoice } from '@/lib/brand-choice';

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({
    defaultOptions: { queries: {
      retry: false, staleTime: 15_000, refetchOnWindowFocus: true,
      // Every cached answer belongs to the brand chosen when it was asked for (the API reads X-Brand-Id).
      queryKeyHashFn: (key) => hashKey([chosenBrandId(), ...key]),
    } },
  }));
  const brandId = useSyncExternalStore(subscribeBrandChoice, chosenBrandId, () => null);
  // A new brand remounts the tree, so every query re-reads under the new brand's cache keys.
  return <QueryClientProvider client={client}><Fragment key={brandId ?? 'none'}>{children}</Fragment></QueryClientProvider>;
}
