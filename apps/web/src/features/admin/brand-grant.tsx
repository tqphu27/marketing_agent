'use client';

import { brandAllowanceSchema, brandGrantInputSchema } from '@campaign/shared';
import { useRef, useState } from 'react';
import { Button, ErrorText, Field, Load, Modal } from '@/components/ui';
import { ApiFailure } from '@/lib/api';
import { useApi, useApiAction, useSession } from '@/lib/use-api';

const usd = (micro: number) => `$${(micro / 1_000_000).toFixed(2)}`;
const number = new Intl.NumberFormat('vi-VN');

/** What is left of a brand's model allowance and credit; an admin gives more here, always with a reason. */
export function BrandGrant({ brandId }: { brandId: string }) {
  const allowance = useApi(`/admin/brands/${brandId}/allowance`, brandAllowanceSchema);
  const isAdmin = useSession().data?.user.role === 'admin';
  const [open, setOpen] = useState(false);
  const data = allowance.data;
  return <section className="mt-8! mb-8">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <h2>Hạn mức và credit</h2>
      {isAdmin && <Button variant="secondary" onClick={() => setOpen(true)}>Cấp thêm</Button>}
    </div>
    <Load loading={allowance.isLoading} error={allowance.error} retry={() => void allowance.refetch()}>
      {data && <p className="text-sm">
        {data.grantedMicroUsd ? <>Hạn mức mô hình còn {usd(Math.max(0, data.leftMicroUsd))} trên {usd(data.grantedMicroUsd)} đã cấp</> : 'Chưa được cấp hạn mức mô hình'} · {number.format(data.credits)} credit
        <span className="block text-muted">Chủ thương hiệu chỉ thấy số credit.</span>
      </p>}
    </Load>
    <Modal open={open} setOpen={setOpen} title="Cấp thêm cho thương hiệu"><GrantForm brandId={brandId} done={() => setOpen(false)} /></Modal>
  </section>;
}

function GrantForm({ brandId, done }: { brandId: string; done: () => void }) {
  // One key per form: a second press, or a retry after a lost connection, cannot give twice.
  const key = useRef(crypto.randomUUID());
  const [dollars, setDollars] = useState('');
  const [credits, setCredits] = useState('');
  const [reason, setReason] = useState('');
  const [invalid, setInvalid] = useState<string | null>(null);
  const save = useApiAction();
  const send = () => {
    const amount = Number(dollars.replace(',', '.') || 0);
    if (!Number.isFinite(amount)) { setInvalid('Nhập số USD, ví dụ 3 hoặc 1,5.'); return; }
    const checked = brandGrantInputSchema.safeParse({ microUsd: Math.round(amount * 1_000_000), credits: Number(credits || 0), reason });
    if (!checked.success) { setInvalid(checked.error.issues[0].message); return; }
    setInvalid(null);
    save.mutate({ path: `/admin/brands/${brandId}/grants`, key: key.current, body: checked.data }, {
      onSuccess: done,
      // The first try did land, with other amounts: what they send next is a new grant.
      onError: (error) => { if (error instanceof ApiFailure && error.status === 409) key.current = crypto.randomUUID(); },
    });
  };
  return <form className="grant-form grid gap-4" onSubmit={(event) => { event.preventDefault(); if (!save.isPending) send(); }}>
    <Field label="Hạn mức mô hình (USD)" hint="Chi phí tối đa đội được dùng thêm cho thương hiệu này. Để trống nếu chỉ cấp credit.">
      {(props) => <input {...props} className="control" inputMode="decimal" value={dollars} onChange={(event) => setDollars(event.currentTarget.value.replace(/[^\d.,]/g, ''))} />}
    </Field>
    <Field label="Credit" hint="Bài đang chờ credit sẽ được làm tiếp. Để trống nếu chỉ cấp hạn mức.">
      {(props) => <input {...props} className="control" inputMode="numeric" value={credits} onChange={(event) => setCredits(event.currentTarget.value.replace(/\D/g, ''))} />}
    </Field>
    <Field label="Lý do" hint="Bắt buộc, ghi vào nhật ký.">
      {(props) => <input {...props} className="control" value={reason} maxLength={500} onChange={(event) => setReason(event.currentTarget.value)} />}
    </Field>
    {invalid && <p className="text-sm text-danger" role="alert">{invalid}</p>}
    <ErrorText error={save.error} />
    <div><Button type="submit" variant="primary" pending={save.isPending}>Cấp thêm</Button></div>
  </form>;
}
