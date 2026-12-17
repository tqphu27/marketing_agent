'use client';

import * as Dialog from '@radix-ui/react-dialog';
import { cva, type VariantProps } from 'class-variance-authority';
import { AlertCircle, ArrowLeft, ChevronLeft, ChevronRight, Clock3, LoaderCircle, X } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type ReactNode } from 'react';
import { twMerge } from 'tailwind-merge';
import { ApiFailure } from '@/lib/api';
import { dateTime, integer } from '@/lib/format';
import messages from '@/messages/vi.json';

export const buttonClass = cva(
  'ui-button inline-flex min-h-11 items-center justify-center gap-2 rounded-md border px-3.5 text-sm font-medium leading-5 disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-9',
  { variants: { variant: {
    primary: 'border-primary bg-primary text-on-primary ui-primary',
    secondary: 'ui-secondary border-line bg-background hover:bg-subtle text-ink',
    ghost: 'ui-ghost border-transparent bg-transparent text-ink',
    destructive: 'border-transparent text-ink hover:bg-subtle',
  } }, defaultVariants: { variant: 'secondary' } },
);

export function Button({ className, variant, pending, children, disabled, type = 'button', ...props }:
  ComponentPropsWithRef<'button'> & VariantProps<typeof buttonClass> & { pending?: boolean }) {
  return <button {...props} type={type} className={twMerge(buttonClass({ variant }), 'relative', className)}
    disabled={disabled || pending} aria-busy={pending || undefined}>
    <span className={`inline-flex items-center justify-center gap-2 ${pending ? 'invisible' : ''}`}>{children}</span>
    {pending && <LoaderCircle aria-hidden className="absolute size-4 animate-spin" />}
  </button>;
}

export function LinkButton({ href, variant, className, children }: { href: string; children: ReactNode; className?: string } & VariantProps<typeof buttonClass>) {
  return <Link href={href} className={twMerge(buttonClass({ variant }), className)}>{children}</Link>;
}

export function Field({ label, hint, error, children }: {
  label: string; hint?: string; error?: string;
  children: (props: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }) => ReactNode;
}) {
  const id = useId();
  return <div className="grid min-w-0 gap-1.5">
    <label className="field-label text-[13px] font-medium" htmlFor={id}>{label}</label>
    {children({ id, 'aria-describedby': hint || error ? `${id}-help` : undefined, 'aria-invalid': error ? true : undefined })}
    {(error || hint) && <small className={error ? 'text-danger' : 'text-muted'} id={`${id}-help`}>{error || hint}</small>}
  </div>;
}

export function MoneyInput({ value, onChange, ...props }: {
  value: number; onChange: (value: number) => void; id?: string;
}) {
  return <div className="relative">
    <input {...props} className="control pr-8 text-right tabular-nums" inputMode="numeric" value={value ? integer(value) : ''}
      onChange={(event) => onChange(Number(event.currentTarget.value.replace(/\D/g, '')) || 0)} />
    <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted">đ</span>
  </div>;
}

const statusTones: Partial<Record<keyof typeof messages.status, 'info' | 'warning' | 'success' | 'danger'>> = {
  pending_review: 'info', pending_payment: 'warning', recruiting: 'info', running: 'info',
  paused: 'warning', reconciling: 'info', completed: 'success', invited: 'info', accepted: 'success',
  waitlisted: 'warning', drafting: 'info', in_review: 'info', changes_requested: 'warning', ready_to_post: 'info',
  posted: 'info', approved: 'success', paid: 'success', overdue: 'danger', disputed: 'danger',
  rejected: 'danger', locked: 'danger', ready: 'warning', held: 'warning', active: 'success',
  expired: 'danger', resolved: 'success', refunded: 'success', pending: 'warning', open: 'info',
  warned: 'warning', restricted: 'warning', new: 'info', contacted: 'success', void: 'danger',
};
export function StatusBadge({ status }: { status: string }) {
  const known = Object.hasOwn(messages.status, status) ? status as keyof typeof messages.status : undefined;
  const tone = known ? statusTones[known] : undefined;
  return <span className="status-badge" data-tone={tone} data-status={known}>
    <span className="status-dot" aria-hidden />{known ? messages.status[known] : status}
  </span>;
}

export function DeadlineChip({ at, label, neutral }: { at: string; label: string; neutral?: boolean }) {
  const [current, setCurrent] = useState(0);
  useEffect(() => {
    const tick = () => setCurrent(Date.now());
    tick();
    const timer = setInterval(tick, 60_000);
    return () => clearInterval(timer);
  }, []);
  const hours = (new Date(at).getTime() - current) / 3_600_000;
  return <span className={`inline-flex items-center gap-1.5 text-xs ${!neutral && current && hours < 0 ? 'text-danger' : !neutral && current && hours < 24 ? 'text-warning' : 'text-muted'}`}>
    <Clock3 className="size-3.5" aria-hidden />{label} {dateTime(at)}
  </span>;
}

export function Countdown({ at }: { at: string }) {
  const [seconds, setSeconds] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setSeconds(Math.max(0, Math.floor((new Date(at).getTime() - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 1_000);
    return () => clearInterval(timer);
  }, [at]);
  if (seconds === null) return null;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return <span className={`mono ${seconds === 0 ? 'text-danger' : hours < 24 ? 'text-warning' : 'text-muted'}`}>{seconds > 0 ? `Còn ${hours} giờ ${minutes} phút` : 'Đã hết hạn'}</span>;
}

export function PageHeader({ title, description, back, action, compact }: { title: string; description?: string; back?: string; action?: ReactNode; compact?: boolean }) {
  // Compact: the workspace toolbar already names the page on desktop, so the heading is only shown on smaller screens.
  if (compact) return <header className="page-heading page-compact"><h1>{title}</h1>{action}</header>;
  return <header className="page-heading mb-6 flex flex-wrap items-end justify-between gap-3 sm:mb-8">
    <div className="min-w-0">
      {back && <Link href={back} className="mb-2 inline-flex min-h-11 items-center gap-1.5 text-sm text-muted hover:text-ink sm:min-h-8"><ArrowLeft aria-hidden className="size-4" />Quay lại</Link>}
      <h1 className="break-words">{title}</h1>
      {description && <p className="mt-1 max-w-prose text-muted">{description}</p>}
    </div>
    {action}
  </header>;
}

export function Section({ title, action, children, className = '' }: { title?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`section-card ${className}`}>
    {(title || action) && <header className="mb-4 flex flex-wrap items-center justify-between gap-2">{title && <h2>{title}</h2>}{action}</header>}
    {children}
  </section>;
}

export function Empty({ text, action }: { text?: string; action?: ReactNode }) {
  const t = useTranslations('common');
  return <div className="grid justify-items-start gap-3 border-t border-line py-4 text-muted"><p>{text ?? t('empty')}</p>{action}</div>;
}

export function ErrorText({ error }: { error?: unknown }) {
  if (!error) return null;
  return <p className="flex gap-2 text-sm text-danger" role="alert">
    <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />{error instanceof Error ? error.message : 'Có lỗi xảy ra. Vui lòng thử lại.'}
  </p>;
}

export function Load({ loading, error, retry, children }: { loading?: boolean; error?: unknown; retry?: () => void; children: ReactNode }) {
  const t = useTranslations('common');
  const [showLoading, setShowLoading] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShowLoading(Boolean(loading)), loading ? 200 : 0);
    return () => clearTimeout(timer);
  }, [loading]);
  if (loading && !showLoading) return null;
  if (loading) return <div role="status" aria-label={t('loading')} className="grid gap-3">
    <div className="skeleton h-16" /><div className="skeleton h-24" /><div className="skeleton h-24" />
  </div>;
  if (error instanceof ApiFailure && error.status === 403) return <Forbidden />;
  if (error) return <div className="grid justify-items-start gap-3"><ErrorText error={error} />{retry && <Button onClick={retry}>{t('retry')}</Button>}</div>;
  return children;
}

export function Forbidden() {
  return <Section title="403 · Không có quyền"><p className="text-muted">Tài khoản của bạn chưa có quyền truy cập khu vực này.</p>
    <Link href="/login" className="inline-link mt-3 inline-block">Đổi tài khoản</Link></Section>;
}

export function TabStrip<T extends string | number>({ items, value, onChange, label }: {
  items: { id: T; label: string; count?: number }[]; value: T; onChange: (id: T) => void; label: string;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const marker = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const container = rail.current;
    const line = marker.current;
    if (!container || !line) return;
    const update = () => {
      const tab = container.querySelector<HTMLElement>('[aria-pressed=true]');
      if (!tab) return;
      line.style.transform = `translate(${tab.offsetLeft}px, ${tab.offsetTop + tab.offsetHeight - 2}px) scaleX(${tab.offsetWidth})`;
    };
    update();
    const resize = new ResizeObserver(update);
    resize.observe(container);
    for (const button of container.querySelectorAll('button')) resize.observe(button);
    return () => resize.disconnect();
  }, [value, items]);
  return <div ref={rail} role="group" aria-label={label} className="relative mb-5 flex flex-wrap border-b border-line">
    {items.map((item) => <Button key={item.id} variant="ghost" aria-pressed={item.id === value}
      className={`rounded-none ${item.id === value ? 'font-semibold text-ink' : 'text-muted'}`} onClick={() => onChange(item.id)}>
      {item.label}{item.count !== undefined && <span className="mono text-muted">{item.count}</span>}
    </Button>)}
    <span ref={marker} aria-hidden className="tab-marker pointer-events-none absolute left-0 top-0 h-0.5 w-px origin-left bg-(--accent)" />
  </div>;
}

export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  return <nav aria-label="Tiến độ">
    <span className="mb-2 block text-sm font-medium text-muted sm:hidden">Bước {current + 1}/{steps.length} · {steps[current]}</span>
    <ol className="hidden gap-1 sm:flex">
      {steps.map((step, index) => <li key={step} aria-current={index === current ? 'step' : undefined}
        className={`flex-1 border-t-2 pt-2 text-xs font-medium ${index <= current ? 'border-(--accent) text-ink' : 'border-line text-muted'}`}>{step}</li>)}
    </ol>
    <progress aria-label="Tiến độ" className="h-1 w-full accent-primary sm:hidden" value={current + 1} max={steps.length} />
  </nav>;
}

export function Modal({ open, setOpen, title, description, children, side, start, trigger }: {
  open: boolean; setOpen: (open: boolean) => void; title: string; description?: string;
  children: ReactNode; side?: boolean; start?: boolean; trigger?: ReactNode;
}) {
  const dragStart = useRef<number | null>(null);
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    {trigger && <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>}
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className={`panel dialog-panel grid gap-4 ${start ? 'dialog-start' : side ? 'dialog-side' : ''}`} {...(!description ? { 'aria-describedby': undefined } : {})}>
        {!start && <div aria-hidden className="-mx-6 -mt-4 flex h-4 touch-none items-center justify-center sm:hidden"
          onPointerDown={(event) => {
            dragStart.current = event.clientY;
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerUp={(event) => {
            if (dragStart.current !== null && event.clientY - dragStart.current > 72) setOpen(false);
            dragStart.current = null;
          }}
          onPointerCancel={() => { dragStart.current = null; }}>
          <span className="h-1 w-8 rounded-md bg-line" />
        </div>}
        <div className="dialog-heading pr-10"><Dialog.Title asChild><h2>{title}</h2></Dialog.Title>
          {description && <Dialog.Description className="mt-1 text-sm text-muted">{description}</Dialog.Description>}</div>
        <Dialog.Close asChild><Button className="header-icon absolute right-3 top-3" aria-label="Đóng" variant="ghost"><X className="size-4" aria-hidden /></Button></Dialog.Close>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

/** Page numbers around the current one, with gaps: 1 … 4 5 6 … 12. */
function pageList(page: number, count: number): (number | null)[] {
  const wanted = new Set([1, count, page - 1, page, page + 1].filter((n) => n >= 1 && n <= count));
  const sorted = [...wanted].sort((a, b) => a - b);
  return sorted.flatMap((n, i) => (i > 0 && n - sorted[i - 1] > 1 ? [null, n] : [n]));
}

/** Shared pagination: previous / page numbers / next, with "a–b of n". Renders nothing for a single page. */
export function Pagination({ page, total, pageSize, onPage, label = 'Phân trang' }: {
  page: number; total: number; pageSize: number; onPage: (page: number) => void; label?: string;
}) {
  const count = Math.max(1, Math.ceil(total / pageSize));
  if (count <= 1) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return <nav className="pagination" aria-label={label}>
    <span className="pagination-range">{integer(from)}–{integer(to)} / {integer(total)}</span>
    <div className="pagination-pages">
      <button type="button" className="pagination-step" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Trang trước"><ChevronLeft className="size-4" aria-hidden /></button>
      {pageList(page, count).map((n, i) => n === null
        ? <span key={`gap-${i}`} className="pagination-gap" aria-hidden>…</span>
        : <button type="button" key={n} className="pagination-page" aria-current={n === page ? 'page' : undefined} onClick={() => onPage(n)} aria-label={`Trang ${n}`}>{n}</button>)}
      <button type="button" className="pagination-step" disabled={page >= count} onClick={() => onPage(page + 1)} aria-label="Trang sau"><ChevronRight className="size-4" aria-hidden /></button>
    </div>
  </nav>;
}

/**
 * Table with its header pinned while the rows scroll inside the frame (the page's filters stay in view).
 * More than `pageSize` rows are paged here; server-paged lists pass at most a page and add their own `Pagination`.
 */
export function Table<T>({ rows: all, columns, keyOf, onRowClick, pageSize = 25 }: {
  rows: T[]; columns: { label: string; numeric?: boolean; width?: number; render: (row: T) => ReactNode }[]; keyOf: (item: T) => string; onRowClick?: (row: T) => void; pageSize?: number;
}) {
  const [page, setPage] = useState(1);
  const count = Math.max(1, Math.ceil(all.length / pageSize));
  const current = Math.min(page, count);
  const rows = all.length > pageSize ? all.slice((current - 1) * pageSize, current * pageSize) : all;
  const frame = useRef<HTMLDivElement>(null);
  const goTo = (next: number) => { setPage(next); frame.current?.scrollTo({ top: 0 }); };
  // Fit the frame to what is left of the window below it, so the page itself doesn't scroll and its filters stay put.
  useLayoutEffect(() => {
    const node = frame.current;
    const main = node?.closest('.app-main');
    if (!node || !main || !matchMedia('(min-width: 1024px)').matches) return;
    const fit = () => {
      const top = node.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop;
      const room = main.clientHeight - top - (all.length > pageSize ? 64 : 24);
      node.style.maxHeight = `${Math.max(320, room)}px`;
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(main);
    return () => watch.disconnect();
  }, [all.length, pageSize]);
  return <>
    <div ref={frame} className="data-table-frame table-scroll hidden md:block">
      <table className="w-full text-left text-sm">
        {columns.some((column) => column.width) && <colgroup>{columns.map((column) => <col key={column.label} style={{ width: column.width }} />)}</colgroup>}
        <thead className="sticky top-0 border-b border-line text-[13px]"><tr>{columns.map((column) => <th scope="col" className={`px-3 py-2 font-medium ${column.numeric ? "text-right" : ""}`} key={column.label}>{column.label}</th>)}</tr></thead>
        <tbody>{rows.map((row) => <tr key={keyOf(row)} className={`border-b border-line hover:bg-subtle ${onRowClick ? 'cursor-pointer' : ''}`}
          onClick={onRowClick ? (event) => { if (!(event.target as Element).closest('a, button, input, label')) onRowClick(row); } : undefined}>
          {columns.map((column) => <td className={`max-w-100 px-3 py-2 wrap-break-word ${column.numeric ? "text-right tabular-nums" : ""}`} key={column.label}>{column.render(row)}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
    <div className="data-table-stack grid gap-2 md:hidden">{rows.map((row) => <dl key={keyOf(row)} className="grid min-w-0 gap-2 border-b border-line py-3 text-sm">
      {columns.map((column) => <div key={column.label} className="grid grid-cols-[minmax(0,0.7fr)_minmax(0,1fr)] items-center gap-2">
        <dt className="text-xs text-muted">{column.label}</dt><dd className="min-w-0 wrap-break-word">{column.render(row)}</dd>
      </div>)}
    </dl>)}</div>
    <Pagination page={current} total={all.length} pageSize={pageSize} onPage={goTo} />
  </>;
}
