'use client';

import { defaultWeekPosts, ideaAngleLabels, ideaBankSchema, maxWeekPosts, rhythmNote, weekAppWaitHours, weekDraftInputSchema, weekDraftResponseSchema, weekOptionsSchema, type IdeaBankItemView, type ResearchKind } from '@campaign/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus } from 'lucide-react';
import { useState } from 'react';
import { Button, ErrorText, Field, LinkButton, Load, Modal } from '@/components/ui';
import { ResearchPicker, useResearch } from '@/features/brand/research';
import { api } from '@/lib/api';
import { useApi } from '@/lib/use-api';

type Week = { start: string; label: string };

/** "Soạn kế hoạch tuần" on the plan screen: the team drafts the week and sends one card in the chat. */
export function WeekDraftButton({ brands, weeks, initialWeek }: { brands: { id: string; name: string }[]; weeks: Week[]; initialWeek: string }) {
  const [open, setOpen] = useState(false);
  return <Modal open={open} setOpen={setOpen} title="Soạn kế hoạch tuần" description="Đội đọc hồ sơ, chuyện bạn kể và kết quả các bài trước, rồi gửi một thẻ trong chat để bạn duyệt. Chưa trừ credit."
    trigger={<Button variant="primary" className="week-draft-open"><CalendarPlus className="size-4" aria-hidden /><span>Soạn kế hoạch tuần</span></Button>}>
    {open && <WeekDraftForm brands={brands} weeks={weeks} initialWeek={initialWeek} onDone={() => setOpen(false)} />}
  </Modal>;
}

function WeekDraftForm({ brands, weeks, initialWeek, onDone }: { brands: { id: string; name: string }[]; weeks: Week[]; initialWeek: string; onDone: () => void }) {
  const client = useQueryClient();
  const [brandId, setBrandId] = useState(brands[0].id);
  const [weekStart, setWeekStart] = useState(initialWeek);
  const [picked, setPicked] = useState<number | null>(null);
  const [research, setResearch] = useState<ResearchKind[]>([]);
  const options = useApi(`/brands/${brandId}/week-options`, weekOptionsSchema);
  const looks = useResearch(brandId);
  const usual = options.data?.usual;
  // Starts from the approved rhythm until they pick a number themselves.
  const count = picked ?? usual ?? defaultWeekPosts;
  const rhythm = rhythmNote(count, usual);
  const [note, setNote] = useState('');
  const [invalid, setInvalid] = useState<string | null>(null);
  const ask = useMutation({
    mutationFn: (body: unknown) => api(`/brands/${brandId}/week-drafts`, { method: 'POST', body, schema: weekDraftResponseSchema }),
    onSuccess: () => client.invalidateQueries({ predicate: ({ queryKey }) => String(queryKey[0]).startsWith(`/brands/${brandId}/`) }),
  });
  if (ask.data) {
    const { status, already, count: posts, researching } = ask.data;
    return <div className="week-draft">
      <p role="status">{status === 'waiting' ? `Tuần này đã có ${posts} bài đang chờ bạn duyệt trong chat.${note.trim() ? ' Lời dặn vừa rồi đã ghi sẵn vào thẻ, bạn bấm "Soạn lại" để gửi.' : ''}`
        : already ? 'Đội đang soạn tuần này rồi. Xong đội gửi thẻ trong chat.' : researching ? `Đội tìm hiểu trước rồi mới soạn ${posts} bài. Tìm xong đội gửi thẻ trong chat để bạn xác nhận; chậm nhất ${weekAppWaitHours} giờ nữa đội soạn với những gì đã có.`
        : `Đội đang soạn ${posts} bài. Xong đội gửi một thẻ trong chat để bạn duyệt.`}</p>
      <div className="cal-detail-actions"><LinkButton href="/brand" variant="primary">Mở chat</LinkButton><Button variant="ghost" onClick={onDone}>Đóng</Button></div>
    </div>;
  }
  return <form className="week-draft" onSubmit={(event) => {
    event.preventDefault();
    const checked = weekDraftInputSchema.safeParse({ weekStart, count, note: note.trim() || undefined, research: research.length ? research : undefined });
    if (!checked.success) { setInvalid(checked.error.issues[0].message); return; }
    setInvalid(null);
    ask.mutate(checked.data);
  }}>
    {brands.length > 1 && <Field label="Thương hiệu">{(props) => <select {...props} className="control" value={brandId} onChange={(event) => { setBrandId(event.currentTarget.value); setPicked(null); setResearch([]); }}>
      {brands.map((brand) => <option key={brand.id} value={brand.id}>{brand.name}</option>)}
    </select>}</Field>}
    <div className="cal-change-fields">
      <Field label="Tuần">{(props) => <select {...props} className="control" value={weekStart} onChange={(event) => setWeekStart(event.currentTarget.value)}>
        {weeks.map((week) => <option key={week.start} value={week.start}>{week.label}</option>)}
      </select>}</Field>
      <Field label="Số bài">{(props) => <select {...props} className="control" value={count} onChange={(event) => setPicked(Number(event.currentTarget.value))}>
        {Array.from({ length: maxWeekPosts }, (_, index) => index + 1).map((value) => <option key={value} value={value}>{value} bài</option>)}
      </select>}</Field>
    </div>
    {rhythm && <p className="text-sm text-muted" role="status">{rhythm}</p>}
    <Field label="Dặn đội (không bắt buộc)">{(props) => <textarea {...props} className="control" rows={2} maxLength={500} value={note} onChange={(event) => setNote(event.currentTarget.value)} placeholder="Ví dụ: ưu tiên cái mới ra, cuối tuần có dịp gì, điều cần tránh" />}</Field>
    {looks.data && looks.data.canEdit && looks.data.kinds.length > 0 && <details className="week-research">
      <summary>Tìm hiểu thêm trước khi lên kế hoạch{research.length > 0 && ` (${research.length})`}</summary>
      <p className="text-sm text-muted">Đội tìm trên mạng, gửi bạn xác nhận rồi mới soạn. Có thể mất tới {weekAppWaitHours} giờ.</p>
      <ResearchPicker list={looks.data} picked={research} onPick={setResearch} />
    </details>}
    <IdeaList key={brandId} brandId={brandId} />
    {invalid && <p className="ai-failed" role="alert">{invalid}</p>}
    <ErrorText error={ask.error} />
    <div className="cal-detail-actions"><Button type="submit" variant="primary" pending={ask.isPending}>Nhờ đội soạn</Button></div>
  </form>;
}

/** Ideas kept for this brand. The owner need not touch them; one they want goes first, one they drop never comes back. */
function IdeaList({ brandId }: { brandId: string }) {
  const client = useQueryClient();
  const path = `/brands/${brandId}/idea-bank`;
  const ideas = useApi(path, ideaBankSchema);
  const change = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'new' | 'kept' | 'dropped' }) => api(`${path}/${id}`, { method: 'POST', body: { status } }),
    onSettled: () => client.invalidateQueries({ queryKey: [path] }),
  });
  const row = (idea: IdeaBankItemView) => <li key={idea.id}>
    <span><strong>{idea.topic}</strong><small>{[idea.about, idea.angle && ideaAngleLabels[idea.angle], idea.hasStory && 'có chuyện thật'].filter(Boolean).join(' · ')}</small></span>
    <Button variant="ghost" aria-pressed={idea.status === 'kept'} disabled={change.isPending} onClick={() => change.mutate({ id: idea.id, status: idea.status === 'kept' ? 'new' : 'kept' })}>{idea.status === 'kept' ? 'Đang ưu tiên' : 'Ưu tiên'}</Button>
    <Button variant="ghost" disabled={change.isPending} aria-label={`Bỏ ý tưởng: ${idea.topic}`} onClick={() => change.mutate({ id: idea.id, status: 'dropped' })}>Bỏ</Button>
  </li>;
  return <Load loading={ideas.isLoading} error={ideas.error} retry={() => void ideas.refetch()}>
    {ideas.data && ideas.data.data.length > 0 && <details className="week-ideas">
      <summary>Ý tưởng đội đang giữ ({ideas.data.data.length})</summary>
      <ul>{ideas.data.data.map(row)}</ul>
      <ErrorText error={change.error} />
    </details>}
  </Load>;
}
