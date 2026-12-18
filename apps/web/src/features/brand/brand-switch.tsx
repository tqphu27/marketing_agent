'use client';

import { myBrandListSchema, type MyBrand } from '@campaign/shared';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Check, ChevronDown } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { z } from 'zod';
import { api } from '@/lib/api';
import { chooseBrand, chosenBrandId, subscribeBrandChoice } from '@/lib/brand-choice';

/** Every brand the signed-in member belongs to, with its kind and the cards waiting for them. */
export function useMyBrands(enabled = true) {
  // Polled like the to-do list, since the waiting counts move as the team works.
  return useQuery({ queryKey: ['/me/brands'], enabled, refetchInterval: 20000, queryFn: ({ signal }) => api('/me/brands', { schema: myBrandListSchema, signal }) });
}

/**
 * The brand that the single-brand `/brand/*` routes (settings) act on, sent as X-Brand-Id. A stored choice that is no
 * longer theirs (or none) falls back to the oldest brand. Screens that span brands do not use it.
 */
export function useBrandChoice(enabled: boolean) {
  const list = useMyBrands(enabled);
  const chosen = useSyncExternalStore(subscribeBrandChoice, chosenBrandId, () => null);
  const brands = list.data?.data ?? [];
  const valid = brands.some((brand) => brand.id === chosen);
  useEffect(() => {
    if (enabled && list.data && !valid) chooseBrand(list.data.data[0]?.id ?? null);
  }, [enabled, list.data, valid]);
  return { list, brands, chosen, ready: !enabled || (list.isSuccess && (valid || brands.length === 0)) };
}

export const brandInitials = (name: string) =>
  name.trim().split(/\s+/).filter((part) => /\p{L}|\p{N}/u.test(part[0] ?? '')).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '·';
export const brandKind = (brand: Pick<MyBrand, 'channelType'>) => brand.channelType === 'personal' ? 'Kênh cá nhân' : 'Doanh nghiệp';

/**
 * Which brands a screen shows: all of them by default, or the one in `?brand=`. `tagged` is true when items from
 * several brands sit together and each needs its brand's name.
 */
export function useBrandScope(param?: string) {
  const list = useMyBrands();
  const router = useRouter();
  const pathname = usePathname();
  const brands = list.data?.data ?? [];
  const selected = brands.find((brand) => brand.id === param) ?? null;
  const ids = selected ? [selected.id] : brands.map((brand) => brand.id);
  return {
    list, brands, selected, ids,
    tagged: !selected && brands.length > 1,
    nameOf: (id: string) => brands.find((brand) => brand.id === id)?.name ?? '',
    setBrand: (id: string | null) => router.replace(id ? `${pathname}?brand=${id}` : pathname, { scroll: false }),
  };
}

/** One query per brand in scope; results keep their brand id. `query` is left out of the cache key so invalidating the path reaches it. */
export function useBrandQueries<T>(ids: string[], path: (brandId: string) => string, schema: z.ZodType<T>, options: { enabled?: boolean; refetchInterval?: number; key?: string; query?: string } = {}) {
  const queries = useQueries({
    queries: ids.map((brandId) => ({
      queryKey: options.key ? [path(brandId), options.key] : [path(brandId)],
      queryFn: ({ signal }: { signal: AbortSignal }) => api(`${path(brandId)}${options.query ?? ''}`, { schema, signal }),
      enabled: options.enabled ?? true, refetchInterval: options.refetchInterval,
    })),
  });
  return {
    results: queries.flatMap((query, index) => query.data === undefined ? [] : [{ brandId: ids[index], data: query.data }]),
    isLoading: queries.some((query) => query.isLoading),
    error: queries.find((query) => query.error)?.error ?? null,
    refetch: () => queries.forEach((query) => void query.refetch()),
  };
}

type FilterProps = { brands: MyBrand[]; value: string | null; onChange: (id: string | null) => void; allowAll?: boolean };
/** overlay: at the right end of the screen's first row (its tabs or first heading); row: its own row, right-aligned; inline: where it is put. */
type Place = 'overlay' | 'row' | 'inline';

/** "Tất cả thương hiệu" or one brand, at the top of the screen's own content. Hidden for a single brand. */
export function BrandFilter({ place = 'overlay', ...props }: FilterProps & { place?: Place }) {
  if (props.brands.length < 2) return null;
  return <div className="brand-filter-row" data-place={place}><BrandFilterMenu {...props} /></div>;
}

export function BrandFilterMenu({ brands, value, onChange, allowAll = true }: FilterProps) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', escape); };
  }, [open]);
  if (brands.length < 2) return null;
  const current = brands.find((brand) => brand.id === value);
  const options: { id: string | null; label: string }[] = [
    ...(allowAll ? [{ id: null, label: 'Tất cả thương hiệu' }] : []),
    ...brands.map((brand) => ({ id: brand.id, label: brand.name })),
  ];
  const pick = (id: string | null) => { setOpen(false); if (id !== (current?.id ?? null)) onChange(id); };
  return <div className="brand-filter" ref={box}>
    <button type="button" className="brand-filter-button" data-on={current ? '' : undefined} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className="truncate">{current?.name ?? 'Tất cả thương hiệu'}</span><ChevronDown className="size-4 shrink-0" aria-hidden />
    </button>
    {open && <ul className="brand-filter-menu" role="listbox" aria-label="Lọc theo thương hiệu">
      {options.map((option) => {
        const active = option.id === (current?.id ?? null);
        return <li key={option.id ?? 'all'}><button type="button" role="option" aria-selected={active} onClick={() => pick(option.id)}>
          <span className="truncate">{option.label}</span><span className="brand-filter-check" aria-hidden>{active && <Check className="size-4" />}</span>
        </button></li>;
      })}
    </ul>}
  </div>;
}

/** The brand an item belongs to, shown when a list mixes brands. */
export function BrandTag({ name }: { name: string }) {
  return <span className="brand-tag">{name}</span>;
}
