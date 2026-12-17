'use client';

import { myBrandListSchema, type MyBrand } from '@campaign/shared';
import { Check, ChevronsUpDown, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Modal } from '@/components/ui';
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

const SWITCHED = 'campaign-brand-switched';
const initials = (name: string) => name.trim().split(/\s+/).filter((part) => /\p{L}|\p{N}/u.test(part[0] ?? '')).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '·';
const kind = (brand: MyBrand) => brand.channelType === 'personal' ? 'Kênh cá nhân' : 'Quán';

/** Switching remounts the page under the new brand; the note survives that through sessionStorage. */
function useSwitch() {
  const router = useRouter();
  return (brand: MyBrand) => {
    try { sessionStorage.setItem(SWITCHED, brand.name); } catch { /* Storage can be disabled. */ }
    router.push('/brand/todos');
    chooseBrand(brand.id);
  };
}

/** "Đang ở: <tên>" for a moment after a switch. Render once per page. */
export function SwitchedNote() {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    let stored: string | null = null;
    try { stored = sessionStorage.getItem(SWITCHED); sessionStorage.removeItem(SWITCHED); } catch { /* Storage can be disabled. */ }
    if (!stored) return;
    setName(stored);
    const timer = window.setTimeout(() => setName(null), 3000);
    return () => window.clearTimeout(timer);
  }, []);
  return <div className="brand-switched" role="status" aria-live="polite">{name ? `Đang ở: ${name}` : null}</div>;
}

function BrandList({ brands, chosen, onPick }: { brands: MyBrand[]; chosen: string | null; onPick: (brand: MyBrand) => void }) {
  return <div className="brand-picker-list">
    <ul role="listbox" aria-label="Thương hiệu của bạn">
      {brands.map((brand) => {
        const current = brand.id === chosen;
        return <li key={brand.id}>
          <button type="button" role="option" aria-selected={current} className="brand-picker-row" onClick={() => onPick(brand)}>
            <span aria-hidden className="brand-mark-square">{initials(brand.name)}</span>
            <span className="brand-picker-text"><span className="truncate">{brand.name}</span><span className="brand-picker-kind">{kind(brand)}</span></span>
            {brand.pendingCount > 0 && <span className="brand-picker-count" title={`${brand.pendingCount} việc đang chờ bạn`}>{brand.pendingCount > 99 ? '99+' : brand.pendingCount}<span className="sr-only"> việc đang chờ bạn</span></span>}
            <span className="brand-picker-check" aria-hidden>{current && <Check className="size-4" />}</span>
          </button>
        </li>;
      })}
    </ul>
    {/* Owners cannot open another brand themselves yet; staff do it from Quán của tôi. */}
    <button type="button" className="brand-picker-row brand-picker-add" disabled title="Liên hệ đội để mở thêm thương hiệu">
      <span aria-hidden className="brand-mark-square brand-mark-add"><Plus className="size-4" /></span>
      <span className="brand-picker-text"><span>Thêm thương hiệu</span><span className="brand-picker-kind">Liên hệ đội để mở thêm</span></span>
    </button>
  </div>;
}

/** Head of the owner's sidebar: the brand in use, and with two or more, a list to switch. */
export function BrandPicker({ enabled, collapsed }: { enabled: boolean; collapsed?: boolean }) {
  const { brands, chosen } = useBrandChoice(enabled);
  const switchTo = useSwitch();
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
  const current = brands.find((brand) => brand.id === chosen);
  if (!enabled || !current) return null;
  const many = brands.length > 1;
  const head = <>
    <span aria-hidden className="brand-mark-square">{initials(current.name)}</span>
    {!collapsed && <span className="brand-picker-text"><span className="truncate font-medium" title={current.name}>{current.name}</span><span className="brand-picker-kind">{kind(current)}</span></span>}
    {many && !collapsed && <ChevronsUpDown className="size-4 shrink-0 text-muted" aria-hidden />}
  </>;
  return <div className="brand-picker" ref={box} data-collapsed={collapsed || undefined}>
    {many
      ? <button type="button" className="brand-picker-head" aria-haspopup="listbox" aria-expanded={open} title={collapsed ? current.name : undefined}
          aria-label={`Thương hiệu đang làm: ${current.name}. Đổi thương hiệu`} onClick={() => setOpen(!open)}>{head}</button>
      : <div className="brand-picker-head" title={collapsed ? current.name : undefined}>{head}</div>}
    {open && <div className="brand-picker-menu"><BrandList brands={brands} chosen={chosen} onPick={(brand) => {
      setOpen(false);
      if (brand.id !== chosen) switchTo(brand);
    }} /></div>}
  </div>;
}

/** Phones: the brand name in the top bar; tapping opens the list as a sheet from the bottom. */
export function BrandPickerMobile({ enabled }: { enabled: boolean }) {
  const { brands, chosen } = useBrandChoice(enabled);
  const switchTo = useSwitch();
  const [open, setOpen] = useState(false);
  const current = brands.find((brand) => brand.id === chosen);
  if (!enabled || !current) return null;
  if (brands.length < 2) return <span className="brand-picker-mobile"><span className="truncate">{current.name}</span></span>;
  return <span className="brand-picker-mobile">
    <Modal open={open} setOpen={setOpen} title="Thương hiệu của bạn" trigger={
      <button type="button" className="brand-picker-mobile-head" aria-label={`Thương hiệu đang làm: ${current.name}. Đổi thương hiệu`}>
        <span className="truncate">{current.name}</span><ChevronsUpDown className="size-4 shrink-0 text-muted" aria-hidden />
      </button>
    }>
      <BrandList brands={brands} chosen={chosen} onPick={(brand) => {
        setOpen(false);
        if (brand.id !== chosen) switchTo(brand);
      }} />
    </Modal>
  </span>;
}
