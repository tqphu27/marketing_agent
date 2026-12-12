'use client';

import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { Children, isValidElement, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button, Modal } from './ui';

type InputProps = { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean };
type PickerProps = InputProps & { label: string; className?: string; required?: boolean; value?: string };
type Option = { value: string | number; children?: ReactNode; disabled?: boolean };

function Picker({ label, children, content, open, setOpen }: {
  label: string; children: ReactNode; content: ReactNode; open: boolean; setOpen: (value: boolean) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [mobile, setMobile] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 639px)');
    const update = () => setMobile(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    if (!open || mobile) return;
    const previous = document.activeElement;
    (ref.current?.querySelector<HTMLInputElement>('input') ?? ref.current?.querySelector('button'))?.focus();
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setOpen(false);
      if (previous instanceof HTMLElement) previous.focus();
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [open, mobile, setOpen]);
  return <div className="relative min-w-0" ref={container}>
    {children}
    {mobile ? <Modal open={open} setOpen={setOpen} title={label}>{content}</Modal> : open &&
      <div ref={ref} className="picker-popover absolute z-20 mt-1 w-max min-w-full max-w-[min(320px,calc(100vw-40px))] rounded-lg border border-line bg-surface p-2"
        onBlur={(event) => { if (event.relatedTarget && !container.current?.contains(event.relatedTarget as Node)) setOpen(false); }}>
        {content}
      </div>}
  </div>;
}

export function SelectControl({ label, value = '', onValueChange, children, required, className, ...props }: PickerProps & {
  onValueChange: (value: string) => void; children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const options = Children.toArray(children).flatMap((node) => isValidElement<Option>(node) && node.type === 'option' ? [node.props] : []);
  const current = options.find((option) => String(option.value) === value);
  const trigger = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const visible = options.filter((option) => String(option.children ?? '').toLocaleLowerCase('vi').includes(search.trim().toLocaleLowerCase('vi')));
  return <Picker label={label} open={open} setOpen={setOpen} content={<>
    {options.length > 7 && <input className="control mb-2" aria-label="Tìm lựa chọn" type="search" placeholder="Tìm…" value={search} onChange={(event) => setSearch(event.currentTarget.value)} />}
    <div id={listId} role="listbox" aria-label={label} className="max-h-64 overflow-auto" onKeyDown={(event) => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      const choices = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
      const index = choices.indexOf(document.activeElement as HTMLButtonElement);
      choices[Math.min(choices.length - 1, Math.max(0, index + (event.key === 'ArrowDown' ? 1 : -1)))]?.focus();
      event.preventDefault();
    }}>
      {visible.map((option) => <button key={option.value} type="button" role="option" aria-selected={String(option.value) === value}
        disabled={option.disabled || (required && option.value === '')}
        className="block min-h-11 w-full rounded-md px-2 text-left text-sm hover:bg-subtle aria-selected:bg-subtle aria-selected:font-semibold disabled:text-muted sm:min-h-8"
        onClick={() => { onValueChange(String(option.value)); trigger.current?.focus(); setOpen(false); }}>{option.children}</button>)}
      {!visible.length && <p className="px-2 py-2 text-sm text-muted">Không có kết quả.</p>}
    </div>
  </>}>
    <button {...props} ref={trigger} type="button" role="combobox" aria-expanded={open} aria-controls={open ? listId : undefined} aria-required={required}
      className={`control flex min-w-0 items-center justify-between gap-2 text-left ${className ?? ''}`}
      onKeyDown={(event) => { if (event.key === 'ArrowDown' && !open) { event.preventDefault(); setSearch(''); setOpen(true); } }}
      onClick={() => { setSearch(''); setOpen(!open); }}>
      <span className="truncate">{current?.children ?? 'Chọn một mục'}</span><ChevronDown className="size-4 shrink-0" strokeWidth={1.5} aria-hidden />
    </button>
  </Picker>;
}

const dateLabel = new Intl.DateTimeFormat('vi-VN', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });
const numberPair = (value: number) => String(value).padStart(2, '0');

export function DateTimeControl({ label, value = '', onValueChange, required, ...props }: PickerProps & { onValueChange: (value: string) => void }) {
  const localToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const [open, setOpen] = useState(false);
  const [draftDate, setDraftDate] = useState('');
  const [draftTime, setDraftTime] = useState('');
  const [month, setMonth] = useState('');
  const currentMonth = month || localToday().slice(0, 7);
  const [year, number] = currentMonth.split('-').map(Number);
  const first = new Date(Date.UTC(year, number - 1, 1));
  const offset = (first.getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const shift = (amount: number) => setMonth(new Date(Date.UTC(year, number - 1 + amount, 1)).toISOString().slice(0, 7));
  const shown = value ? `${value.slice(0,10).split('-').reverse().join('/')} · ${value.slice(11)}` : 'Chọn ngày và giờ';
  return <Picker label={label} open={open} setOpen={setOpen} content={<div className="grid gap-3 p-1">
    <div className="flex items-center justify-between gap-1">
      <Button variant="ghost" className="px-1.5" aria-label="Tháng trước" onClick={() => shift(-1)}><ChevronLeft className="size-4" strokeWidth={1.5} /></Button>
      <span className="text-sm font-medium">{numberPair(number)}/{year}</span>
      <Button variant="ghost" className="px-1.5" aria-label="Tháng sau" onClick={() => shift(1)}><ChevronRight className="size-4" strokeWidth={1.5} /></Button>
    </div>
    <div className="grid grid-cols-7 text-center text-[13px]">
      {['T2','T3','T4','T5','T6','T7','CN'].map((name) => <span className="text-muted" key={name}>{name}</span>)}
      {Array.from({ length: offset }, (_, index) => <span key={'blank-' + index} />)}
      {Array.from({ length: days }, (_, index) => {
        const day = index + 1;
        const date = currentMonth + '-' + numberPair(day);
        return <button type="button" key={day} aria-label={dateLabel.format(new Date(date))} aria-pressed={draftDate === date}
          className="min-h-11 rounded-md hover:bg-subtle sm:min-h-9 aria-pressed:bg-primary aria-pressed:text-on-primary"
          onClick={() => setDraftDate(date)}>{day}</button>;
      })}
    </div>
    <label className="grid gap-1 text-[13px]">Giờ (24 tiếng)<input aria-label="Giờ (24 tiếng)" className="control mono" type="text" inputMode="text" autoComplete="off" placeholder="HH:mm" maxLength={5} value={draftTime} onChange={(event) => setDraftTime(event.currentTarget.value)} /></label>
    <Button disabled={!draftDate || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(draftTime)} onClick={() => {
      onValueChange(draftDate + 'T' + draftTime);
      document.getElementById(props.id)?.focus();
      setOpen(false);
    }}>Áp dụng ngày giờ</Button>
  </div>}>
    <button {...props} type="button" className="control flex items-center justify-between gap-2 text-left" aria-haspopup="dialog" aria-expanded={open}
      onClick={() => {
        const date = value.slice(0, 10) || localToday();
        setDraftDate(date); setMonth(date.slice(0, 7)); setDraftTime(value.slice(11) || '09:00'); setOpen(!open);
      }}>
      <span>{shown}{required && <span className="sr-only"> (bắt buộc)</span>}</span><CalendarDays className="size-4 shrink-0" strokeWidth={1.5} aria-hidden />
    </button>
  </Picker>;
}
