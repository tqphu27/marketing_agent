'use client';

import { chatSubjectListSchema, itemKindLabels, type AssistantMessage, type ChatSubjectView } from '@campaign/shared';
import { ChevronDown, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Load } from '@/components/ui';
import { useApi } from '@/lib/use-api';

export const useSubjects = (brandId: string, enabled = true) => useApi(`/brands/${brandId}/chat/subjects`, chatSubjectListSchema, enabled);
export const subjectKind = (item: ChatSubjectView) => (item.type === 'post' ? 'Bài' : item.type === 'plan' ? 'Kế hoạch' : itemKindLabels[item.itemKind ?? 'dish']);

const FRESH_MS = 6 * 60 * 60_000;

/**
 * What the conversation was last about: the last thing said or tapped, never a card that arrived by itself (it would
 * change the chip while the owner is typing about something else). Older than six hours counts as a new conversation.
 */
export function currentSubject(messages: AssistantMessage[]): ChatSubjectView | null {
  const last = messages.findLast((message) => !message.card);
  return last?.subject && Date.now() - new Date(last.createdAt).getTime() < FRESH_MS ? last.subject : null;
}

/** The "Đang nói về" chip (plan 10.2): shows what "bài này" means, and lets the owner drop it or pick another. */
export function SubjectChip({ brandId, value, onChange, disabled }: { brandId: string; value: ChatSubjectView | null; onChange: (next: ChatSubjectView | null) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, [open]);
  const pick = (next: ChatSubjectView | null) => { onChange(next); setOpen(false); };
  return <div className="ai-subject" ref={box}>
    <button type="button" className="ai-chip ai-subject-chip" data-selected={value ? '' : undefined} data-clear={value ? '' : undefined} aria-expanded={open} disabled={disabled}
      title={value?.label} onClick={() => setOpen(!open)}>
      {value ? <><span>Đang nói về:</span> <strong>{value.label}</strong></> : <>Chọn mục để nói về<ChevronDown className="size-3.5" aria-hidden /></>}
    </button>
    {value && <button type="button" className="ai-subject-clear" aria-label={`Bỏ chủ đề ${value.label}`} title="Bỏ chủ đề" disabled={disabled} onClick={() => pick(null)}><X className="size-3.5" aria-hidden /></button>}
    {open && <div className="ai-subject-list"><SubjectList brandId={brandId} value={value} onPick={pick} /></div>}
  </div>;
}

function SubjectList({ brandId, value, onPick }: { brandId: string; value: ChatSubjectView | null; onPick: (next: ChatSubjectView) => void }) {
  const list = useSubjects(brandId);
  return <Load loading={list.isLoading} error={list.error} retry={() => void list.refetch()}>
    {list.data?.data.length ? <ul aria-label="Những gì có thể chọn để nói về">{list.data.data.map((item) => <li key={item.id}>
      <button type="button" aria-pressed={item.id === value?.id} onClick={() => onPick(item)}><span>{item.label}</span><small>{subjectKind(item)}</small></button>
    </li>)}</ul> : <p className="ai-muted">Chưa có bài, kế hoạch hay mục nào trong hồ sơ để chọn.</p>}
  </Load>;
}
