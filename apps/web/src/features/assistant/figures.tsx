'use client';

import { figuresInputSchema, type FiguresInput } from '@campaign/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Button, ErrorText, Modal } from '@/components/ui';
import { api } from '@/lib/api';

const fields = [['views', 'Lượt xem'], ['likes', 'Thích'], ['comments', 'Bình luận'], ['shares', 'Chia sẻ'], ['saves', 'Lưu']] as const;

/** "Nhập số liệu" of a posted post: the same numbers the chat takes, typed in directly. */
export function FiguresButton({ brandId, contentId, topic, variant }: { brandId: string; contentId: string; topic: string; variant?: 'secondary' }) {
  const [open, setOpen] = useState(false);
  return <Modal open={open} setOpen={setOpen} title="Nhập số liệu" description={topic}
    trigger={variant ? <Button variant={variant}>Nhập số liệu</Button> : <button type="button" className="inline-link">Nhập số liệu</button>}>
    {open && <FiguresForm brandId={brandId} contentId={contentId} done={() => setOpen(false)} />}
  </Modal>;
}

function FiguresForm({ brandId, contentId, done }: { brandId: string; contentId: string; done: () => void }) {
  const client = useQueryClient();
  const key = useRef(crypto.randomUUID());
  const [values, setValues] = useState<Record<string, string>>({});
  const [invalid, setInvalid] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (body: FiguresInput) => api(`/brands/${brandId}/contents/${contentId}/metrics`, { method: 'POST', key: key.current, body }),
    onSuccess: done,
    onSettled: () => client.invalidateQueries({ predicate: ({ queryKey }) => String(queryKey[0]).startsWith(`/brands/${brandId}/`) }),
  });
  return <form className="ai-inputs" noValidate onSubmit={(event) => {
    event.preventDefault();
    const checked = figuresInputSchema.safeParse(values);
    if (checked.success) save.mutate(checked.data);
    else setInvalid(checked.error.issues[0]?.path[0] === 'views' && !values.views ? 'Nhập lượt xem.' : checked.error.issues[0]?.message ?? 'Kiểm tra lại số.');
  }}>
    <p className="ai-muted">Mở thống kê của bài trên ứng dụng rồi nhập số hiện tại vào đây. Ô để trống giữ số đã lưu ở mốc này, chưa có thì tính là 0.</p>
    <div className="ai-metrics">{fields.map(([name, label]) => <label key={name}>
      <span>{label}{name === 'views' && <em aria-hidden> *</em>}</span>
      <input className="control" inputMode="numeric" pattern="[0-9]*" value={values[name] ?? ''} required={name === 'views'} autoFocus={name === 'views'}
        onChange={(event) => { const value = event.currentTarget.value.replace(/\D/g, ''); setInvalid(null); setValues((old) => ({ ...old, [name]: value })); }} />
    </label>)}</div>
    {invalid && <p className="ai-failed" role="alert">{invalid}</p>}
    <ErrorText error={save.error} />
    <div className="brand-survey-actions"><Button type="submit" variant="primary" pending={save.isPending}>Lưu số liệu</Button></div>
  </form>;
}
