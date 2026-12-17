'use client';

import { myBrandListSchema } from '@campaign/shared';
import { useEffect, useSyncExternalStore } from 'react';
import { chooseBrand, chosenBrandId, subscribeBrandChoice } from '@/lib/brand-choice';
import { useApi } from '@/lib/use-api';

/**
 * The brands the signed-in member belongs to and the one in use. A stored choice that is no longer theirs (or none,
 * with several brands) falls back to the oldest brand, as before there was a choice.
 */
export function useBrandChoice(enabled: boolean) {
  const list = useApi('/me/brands', myBrandListSchema, enabled);
  const chosen = useSyncExternalStore(subscribeBrandChoice, chosenBrandId, () => null);
  const brands = list.data?.data ?? [];
  const valid = brands.some((brand) => brand.id === chosen);
  useEffect(() => {
    if (enabled && list.data && !valid) chooseBrand(list.data.data[0]?.id ?? null);
  }, [enabled, list.data, valid]);
  return { list, brands, chosen, ready: !enabled || (list.isSuccess && (valid || brands.length === 0)) };
}

/** Switch between brands; shown only to members of two or more. */
export function BrandSwitch({ enabled }: { enabled: boolean }) {
  const { brands, chosen } = useBrandChoice(enabled);
  if (brands.length < 2) return null;
  return <label className="brand-switch">
    <span className="sr-only">Thương hiệu đang làm việc</span>
    <select value={chosen ?? ''} onChange={(event) => chooseBrand(event.target.value)} title="Đổi thương hiệu">
      {brands.map((brand) => <option key={brand.id} value={brand.id}>{brand.name}</option>)}
    </select>
  </label>;
}
