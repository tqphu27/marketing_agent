'use client';

import { SelectControl, DateTimeControl } from '@/components/pickers';
import {
  branchResponseSchema, campaignDraftSchema, campaignResponseSchema, quoteResponseSchema,
  type CampaignDraft,
} from '@campaign/shared';
import { ArrowRight, Check, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { UploadField, imageAccept, imageHint } from '@/components/forms';
import { Button, ErrorText, Field, Load, MoneyInput, PageHeader, Stepper } from '@/components/ui';
import { api, ApiFailure } from '@/lib/api';
import { fromLocalInput, money, toLocalInput } from '@/lib/format';
import { useApi, useMeta } from '@/lib/use-api';

const steps = ['Mục tiêu', 'Gói việc', 'Brief', 'Chọn người', 'Xem lại'];
const stepTitles = ['Mục tiêu và lịch chạy', 'Nội dung cần đặt', 'Yêu cầu cho người sáng tạo', 'Tiêu chí nhận việc', 'Kiểm tra trước khi gửi'];
type Campaign = z.infer<typeof campaignResponseSchema>;
type Work = NonNullable<CampaignDraft['packages']>[number];

export function CampaignWizard({ id }: { id?: string }) {
  const query = useApi(id ? `/brand/campaigns/${id}` : '', campaignResponseSchema, !!id);
  if (!id) return <WizardForm />;
  return <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
    {query.data && <WizardForm key={query.data.id} existing={query.data} />}
  </Load>;
}

function WizardForm({ existing }: { existing?: Campaign }) {
  const router = useRouter();
  const cache = useQueryClient();
  const meta = useMeta();
  const branches = useApi('/brand/branches', z.array(branchResponseSchema));
  const [step, setStep] = useState(0);
  const [backward, setBackward] = useState(false);
  const [draft, setDraft] = useState<CampaignDraft>(() => ({
    name: existing?.name ?? '', template: existing?.template ?? '',
    branchId: existing?.branchId ?? null, areaCode: existing?.areaCode ?? '',
    startAt: existing?.startAt ?? null, endAt: existing?.endAt ?? null,
    packages: existing?.packages ?? [], brief: existing?.brief ?? '', briefUrl: existing?.briefUrl ?? null,
    briefImageId: existing?.briefImageId ?? null, checklist: existing?.checklist ?? [], forbidden: existing?.forbidden ?? [], selectionMode: existing?.selectionMode ?? 'automatic',
    minTier: existing?.minTier ?? 'new',
  }));
  const draftState = useRef(draft);
  const saved = useRef<{ id: string; version: number } | null>(existing ?? null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const [record, setRecord] = useState<string | undefined>(existing?.id);
  const [pending, setPending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>();
  const [aiBusy, setAiBusy] = useState(false);
  const quote = useApi(record ? `/brand/campaigns/${record}/quote` : '', quoteResponseSchema, !!record);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  function fields<T extends keyof CampaignDraft>(key: T, value: CampaignDraft[T]) {
    changeDraft({ [key]: value });
  }

  function changeDraft(update: Partial<CampaignDraft>) {
    const next = { ...draftState.current, ...update };
    draftState.current = next;
    setDraft(next);
    if (timer.current) clearTimeout(timer.current);
    if (saved.current && draftPayload(next)) {
      timer.current = setTimeout(() => { void save(next).catch(setError); }, 750);
    }
  }

  function draftPayload(current: CampaignDraft) {
    const result = campaignDraftSchema.safeParse({
      ...current, areaCode: current.areaCode || null, template: current.template || null, briefUrl: current.briefUrl || null,
    });
    return result.success ? result.data : null;
  }

  function save(current: CampaignDraft) {
    const work = chain.current.then(async () => {
      const data = draftPayload(current);
      if (!data) throw new Error('Kiểm tra dữ liệu chiến dịch, thù lao, hạn nộp và đường dẫn.');
      const previous = saved.current;
      setSaving(true);
      try {
        const response = await api(previous ? `/brand/campaigns/${previous.id}` : '/brand/campaigns', {
          method: previous ? 'PATCH' : 'POST', body: previous ? { ...data, version: previous.version } : data,
          schema: campaignResponseSchema,
        });
        saved.current = response;
        setRecord(response.id);
        return response;
      } finally { setSaving(false); }
    });
    chain.current = work.then(() => undefined, () => undefined);
    return work;
  }

  function ensureStep() {
    if (step === 0 && (!draft.name.trim() || !draft.branchId || !draft.template || !draft.startAt || !draft.endAt)) {
      throw new Error('Điền tên, mục tiêu, chi nhánh và thời gian chiến dịch.');
    }
    if (step === 1 && !draft.packages?.length) throw new Error('Thêm ít nhất một gói việc.');
    if (step === 2 && !draft.brief?.trim()) throw new Error('Nhập brief để người sáng tạo biết cần làm gì.');
    if (step === 3 && !draft.areaCode) throw new Error('Chọn khu vực tìm người sáng tạo.');
  }

  async function next(submit = false) {
    setError(undefined);
    setPending(true);
    try {
      ensureStep();
      if (timer.current) clearTimeout(timer.current);
      const current = await save(draft);
      await cache.invalidateQueries();
      if (submit) {
        await api(`/brand/campaigns/${current.id}/submit`, { method: 'POST', body: { version: current.version } });
        await cache.invalidateQueries();
        router.push(`/brand/campaigns/${current.id}`);
      } else { setBackward(false); setStep(step + 1); }
    } catch (failure) { setError(failure); }
    finally { setPending(false); }
  }

  function changePackage(index: number, next: Partial<Work>) {
    fields('packages', draft.packages?.map((item, i) => i === index ? { ...item, ...next } : item));
  }

  async function suggest() {
    setAiBusy(true);
    setError(undefined);
    try {
      const result = await api<{ brief: string }>('/brand/campaigns/brief-suggestion', { method: 'POST', body: { template: draft.template } });
      fields('brief', result.brief);
    } catch (failure) { setError(failure); }
    finally { setAiBusy(false); }
  }

  const options = meta.data;
  return <div className="campaign-editor">
    <PageHeader title={existing ? 'Chỉnh sửa chiến dịch' : 'Tạo chiến dịch'}
      back={existing ? `/brand/campaigns/${existing.id}` : '/brand/campaigns'} />
    <Load loading={meta.isLoading || branches.isLoading} error={meta.error ?? branches.error}
      retry={() => { void meta.refetch(); void branches.refetch(); }}>
      <div className="editor-layout">
        <div className="editor-compact-steps"><Stepper steps={steps} current={step} /></div>
        <section className="editor-fieldset" aria-labelledby="editor-step-title">
          <header className="editor-fieldset-heading">
            <h2 id="editor-step-title">{stepTitles[step]}</h2>
            {record && <span className="editor-save text-muted" role="status">
              {saving ? 'Đang lưu…' : <><Check aria-hidden className="size-3.5" />Đã lưu nháp</>}
            </span>}
          </header>
          <form className="editor-form" onSubmit={(event) => { event.preventDefault(); void next(step === 4); }}>
            <div className="editor-fields">
              <div key={step} data-backward={backward || undefined} className="wizard-step grid gap-5">
            {step === 0 && <>
              <Field label="Tên chiến dịch">{(props) => <input {...props} className="control" required value={draft.name} onChange={(e) => fields('name', e.currentTarget.value)} />}</Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Mục tiêu">{(props) => <SelectControl label="Mục tiêu" {...props} required value={draft.template ?? ''} onValueChange={(picked) => fields('template', picked)}>
                  <option value="">Chọn mục tiêu</option>{options?.templates.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </SelectControl>}</Field>
                <Field label="Chi nhánh" hint={!branches.data?.length ? 'Thêm chi nhánh tại Cài đặt trước khi tạo chiến dịch.' : undefined}>{(props) =>
                  <SelectControl label="Chi nhánh" {...props} required value={draft.branchId ?? ''} onValueChange={(picked) => {
                    const branch = branches.data?.find(({ id }) => id === picked);
                    changeDraft({ branchId: branch?.id ?? null, areaCode: branch?.areaCode ?? '' });
                  }}>
                    <option value="">Chọn chi nhánh</option>{branches.data?.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </SelectControl>}</Field>
                <Field label="Bắt đầu (giờ Việt Nam)">{(props) => <DateTimeControl label="Bắt đầu (giờ Việt Nam)" {...props} required value={toLocalInput(draft.startAt)} onValueChange={(picked) => fields('startAt', fromLocalInput(picked))} />}</Field>
                <Field label="Kết thúc (giờ Việt Nam)">{(props) => <DateTimeControl label="Kết thúc (giờ Việt Nam)" {...props} required value={toLocalInput(draft.endAt)} onValueChange={(picked) => fields('endAt', fromLocalInput(picked))} />}</Field>
              </div>
            </>}
            {step === 1 && <>
              {draft.packages?.map((work, index) => <div className="border-b border-line pb-5" key={index}>
                <div className="mb-4 flex items-center justify-between"><h3 className="font-semibold">Gói việc {index + 1}</h3>
                  <Button aria-label={`Xoá gói việc ${index + 1}`} variant="ghost" onClick={() => fields('packages', draft.packages?.filter((_, i) => index !== i))}><Trash2 className="size-4" /></Button></div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Kênh">{(props) => <SelectControl label="Kênh" {...props} value={work.channel} onValueChange={(picked) => changePackage(index, { channel: picked })}>
                    {options?.channels.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</SelectControl>}</Field>
                  <Field label="Loại nội dung">{(props) => <SelectControl label="Loại nội dung" {...props} value={work.contentType} onValueChange={(picked) => changePackage(index, { contentType: picked })}>
                    {options?.contentTypes.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</SelectControl>}</Field>
                  <Field label="Số suất">{(props) => <input {...props} className="control" type="number" min="1" required value={work.slots} onChange={(e) => changePackage(index, { slots: Number(e.currentTarget.value) })} />}</Field>
                  <Field label="Thù lao mỗi suất">{(props) => <MoneyInput {...props} value={work.fee} onChange={(fee) => changePackage(index, { fee })} />}</Field>
                  <Field label="Hạn nộp (giờ Việt Nam)">{(props) => <DateTimeControl label="Hạn nộp (giờ Việt Nam)" {...props} required value={toLocalInput(work.dueAt)} onValueChange={(picked) => changePackage(index, { dueAt: fromLocalInput(picked) ?? '' })} />}</Field>
                  <Field label="Số ngày giữ bài">{(props) => <input {...props} className="control" type="number" min="0" required value={work.keepDays} onChange={(e) => changePackage(index, { keepDays: Number(e.currentTarget.value) })} />}</Field>
                </div>
              </div>)}
              <Button className="justify-self-start" onClick={() => fields('packages', [...(draft.packages ?? []), {
                channel: options?.channels[0]?.id ?? '', contentType: options?.contentTypes[0]?.id ?? '', slots: 1, fee: 0,
                dueAt: draft.endAt ?? '', keepDays: 0,
              }])}><Plus className="size-4" />Thêm gói việc</Button>
            </>}
            {step === 2 && <>
              <Button className="justify-self-start" pending={aiBusy} onClick={() => void suggest()}><Sparkles className="size-4" />Gợi ý brief · giả lập</Button>
              <Field label="Nội dung brief">{(props) => <textarea {...props} className="control" required value={draft.brief} onChange={(e) => fields('brief', e.currentTarget.value)} />}</Field>
              <Field label="Link quán hoặc fanpage">{(props) => <input {...props} className="control" type="url" value={draft.briefUrl ?? ''} onChange={(e) => fields('briefUrl', e.currentTarget.value)} />}</Field>
              <UploadField label="Ảnh brief" purpose="brief" accept={imageAccept} hint={imageHint}
                selection={draft.briefImageId ?? undefined} onFile={(id) => fields('briefImageId', id || null)} />
              {draft.briefImageId && <Button className="justify-self-start" variant="ghost" onClick={() => fields('briefImageId', null)}>Gỡ ảnh brief</Button>}
              <LinesField label="Checklist" values={draft.checklist ?? []} setValues={(value) => fields('checklist', value)} />
              <LinesField label="Điều không được nói" values={draft.forbidden ?? []} setValues={(value) => fields('forbidden', value)} />
            </>}
            {step === 3 && <>
              <Field label="Cách chọn người">{(props) => <SelectControl label="Cách chọn người" {...props} value={draft.selectionMode}
                onValueChange={(picked) => fields('selectionMode', picked === 'manual' ? 'manual' : 'automatic')}>
                <option value="automatic">Tự động mời người phù hợp</option><option value="manual">Tôi duyệt ứng viên trước khi mời</option>
              </SelectControl>}</Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Khu vực">{(props) => <SelectControl label="Khu vực" {...props} value={draft.areaCode ?? ''} required onValueChange={(picked) => fields('areaCode', picked)}>
                  <option value="">Chọn khu vực</option>{options?.areas.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</SelectControl>}</Field>
                <Field label="Hạng tối thiểu">{(props) => <SelectControl label="Hạng tối thiểu" {...props} value={draft.minTier} onValueChange={(picked) => fields('minTier', picked as CampaignDraft['minTier'])}>
                  <option value="new">Mới</option><option value="trusted">Tin cậy</option><option value="priority">Ưu tiên</option></SelectControl>}</Field>
              </div>
            </>}
            {step === 4 && <>
              <div><h3 className="font-semibold">{draft.name}</h3><p className="mt-1 text-sm text-muted">{draft.packages?.length} gói việc · Thanh toán giả lập sau khi vận hành duyệt.</p></div>
              <Load loading={quote.isLoading} error={quote.error} retry={() => void quote.refetch()}>
                {quote.data && <dl className="editor-compact-budget grid gap-2 border-t border-line pt-4 text-sm">
                  <div className="flex justify-between"><dt>Thù lao</dt><dd className="mono">{money(quote.data.subtotal)}</dd></div>
                  <div className="flex justify-between"><dt>Phí nền tảng</dt><dd className="mono">{money(quote.data.fee)}</dd></div>
                  <div className="flex justify-between border-t border-line pt-2 font-semibold"><dt>Tổng ngân sách</dt><dd className="mono">{money(quote.data.total)}</dd></div>
                </dl>}
              </Load>
            </>}
              </div>
              <ErrorText error={error} />
              {error instanceof ApiFailure && error.status === 409 && record &&
                <Button className="justify-self-start" onClick={() => {
                  if (timer.current) clearTimeout(timer.current);
                  router.push(`/brand/campaigns/${record}`);
                }}>Mở bản nháp đã lưu</Button>}
            </div>
            <footer className="editor-actions">
              {step > 0 && <Button onClick={() => { setBackward(true); setStep(step - 1); }}>Quay lại</Button>}
              <Button className="ml-auto" variant="primary" pending={pending} type="submit">
                {step === 4 ? 'Gửi duyệt' : 'Lưu và tiếp tục'}<ArrowRight aria-hidden className="size-4" />
              </Button>
            </footer>
          </form>
        </section>

        <aside className="editor-rail" aria-label="Tiến trình và ngân sách">
          <nav aria-label="Tiến trình" className="editor-progress">
            <h2 className="text-sm! leading-5!">Các bước</h2>
            <ol className="mt-3 grid gap-1">
              {steps.map((label, index) => <li key={label}
                aria-current={index === step ? 'step' : undefined}
                className={`editor-step-list-item ${index === step ? 'is-current' : ''}`}>
                <span className="editor-step-index">{index < step ? <Check className="size-3.5" aria-label="Đã hoàn thành" /> : index + 1}</span>
                {label}
              </li>)}
            </ol>
          </nav>
          <div className="editor-budget">
            <h2 className="mb-4 text-sm! leading-5!">Ngân sách</h2>
            {quote.data ? <dl className="grid gap-2.5 text-sm">
              <div className="flex justify-between gap-2"><dt className="text-muted">Thù lao</dt><dd className="mono">{money(quote.data.subtotal)}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted">Phí nền tảng</dt><dd className="mono">{money(quote.data.fee)}</dd></div>
              <div className="mt-1 grid gap-1 border-t border-line pt-3"><dt className="text-sm font-medium">Tổng ngân sách</dt><dd className="money wrap-break-word">{money(quote.data.total)}</dd></div>
            </dl> : <p className="text-sm leading-6 text-muted">Chi phí sẽ hiện khi bạn thêm gói việc.</p>}
          </div>
        </aside>
      </div>
    </Load>
  </div>;
}

function LinesField({ label, values, setValues }: { label: string; values: string[]; setValues: (values: string[]) => void }) {
  const [raw, setRaw] = useState(values.join('\n'));
  return <Field label={label} hint="Mỗi mục một dòng.">{(props) => <textarea {...props} className="control" value={raw} onChange={(e) => {
    setRaw(e.currentTarget.value);
    setValues(e.currentTarget.value.split('\n').map((line) => line.trim()).filter(Boolean));
  }} />}</Field>;
}
