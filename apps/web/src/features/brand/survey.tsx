'use client';

import {
  brandAnswerLimit, brandProfileSchema, channelTypeSchema, itemKindLabels, itemKinds, itemKindSchema, mainItemField, myBrandCreateSchema, myBrandSchema, profileBasicsInputSchema, profileDishInputSchema, usualItemKind,
  type BrandField, type BrandProfile, type ChannelType, type ItemKind, type MyBrand, type ProfileField,
} from '@campaign/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { Button, ErrorText, Field, Load, Modal } from '@/components/ui';
import { useProfileChange } from '@/features/assistant/profile';
import { api } from '@/lib/api';
import { useApi, useMeta } from '@/lib/use-api';

const kinds: { id: ChannelType; label: string; hint: string }[] = [
  { id: 'business', label: 'Doanh nghiệp, cửa hàng', hint: 'Giới thiệu thứ bạn bán hoặc dịch vụ' },
  { id: 'personal', label: 'Kênh cá nhân', hint: 'Bạn là người kể, nói về chủ đề của mình' },
];

/** "Thêm thương hiệu": the survey in a dialog. Closing it midway keeps the brand; the rest is asked in "Hồ sơ" later. */
export function NewBrandButton({ variant, onCreated }: { variant: 'primary' | 'secondary' | 'ghost'; onCreated: (brandId: string) => void }) {
  const [open, setOpen] = useState(false);
  const made = useRef<string | null>(null);
  const finish = () => {
    setOpen(false);
    if (made.current) onCreated(made.current);
    made.current = null;
  };
  return <Modal open={open} setOpen={(next) => { if (next) setOpen(true); else finish(); }} title="Thêm thương hiệu"
    trigger={<Button variant={variant}><Plus className="size-4" aria-hidden />Thêm thương hiệu</Button>}>
    {open && <BrandSurvey onBrand={(id) => { made.current = id; }} onDone={finish} />}
  </Modal>;
}

/**
 * A few questions when a brand is added, one per screen, each may be skipped. Answers go straight into the profile, so
 * nothing here is asked again by the new-post form or the chat. `brandId`: the brand exists already (made at sign-up).
 */
export function BrandSurvey({ brandId, onBrand, onDone }: { brandId?: string; onBrand?: (brandId: string) => void; onDone: () => void }) {
  const [made, setMade] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const id = made ?? brandId ?? null;
  const profile = useApi(`/brands/${id}/profile`, brandProfileSchema, id !== null);
  if (!id) return <Start onCreated={(brand) => { setMade(brand.id); setStarted(true); onBrand?.(brand.id); }} />;
  return <Load loading={profile.isLoading} error={profile.error} retry={() => void profile.refetch()}>
    {profile.data && (started
      ? <Questions brandId={id} profile={profile.data} onDone={onDone} />
      : <Start brandId={id} profile={profile.data} onSaved={() => setStarted(true)} />)}
  </Load>;
}

type StartProps = { brandId?: undefined; profile?: undefined; onCreated: (brand: MyBrand) => void; onSaved?: undefined }
  | { brandId: string; profile: BrandProfile; onSaved: () => void; onCreated?: undefined };

/** What the brand is. The name is asked only when there is no brand yet. */
function Start({ brandId, profile, onCreated, onSaved }: StartProps) {
  const client = useQueryClient();
  const meta = useMeta();
  const [name, setName] = useState('');
  const [channelType, setChannelType] = useState<ChannelType>(profile?.channelType ?? 'business');
  // A brand never edited still has the industry sign-up gave it, which nobody chose.
  const [industry, setIndustry] = useState(profile && profile.version > 0 ? profile.industry : '');
  const [errors, setErrors] = useState<{ name?: string; industry?: string }>({});
  const save = useMutation({
    mutationFn: async (): Promise<MyBrand | null> => {
      if (!brandId) return api('/me/brands', { method: 'POST', body: myBrandCreateSchema.parse({ name, channelType, industry }), schema: myBrandSchema });
      const body = profileBasicsInputSchema.parse({ name: profile.name, channelType, industry, subIndustry: industry === profile.industry ? profile.subIndustry : null, version: profile.version });
      client.setQueryData([`/brands/${brandId}/profile`], await api(`/brands/${brandId}/profile`, { method: 'PUT', body, schema: brandProfileSchema }));
      return null;
    },
    onSuccess: async (brand) => {
      await client.invalidateQueries({ queryKey: ['/me/brands'] });
      if (brand) onCreated?.(brand); else onSaved?.();
    },
  });
  return <form className="brand-survey" noValidate onSubmit={(event) => {
    event.preventDefault();
    const next = { name: brandId || name.trim() ? undefined : 'Nhập tên thương hiệu.', industry: industry ? undefined : 'Chọn ngành.' };
    setErrors(next);
    if (!next.name && !next.industry) save.mutate();
  }}>
    {!brandId && <Field label="Tên thương hiệu hoặc tên kênh" error={errors.name}>{(props) => <input {...props} className="control" value={name} maxLength={120} autoFocus
      onChange={(event) => { setName(event.currentTarget.value); setErrors((old) => ({ ...old, name: undefined })); }} />}</Field>}
    <fieldset className="brand-survey-kinds"><legend className="field-label">Đây là</legend>
      {kinds.map((kind) => <label key={kind.id} data-on={channelType === kind.id || undefined}>
        <input type="radio" name="channel-type" className="sr-only" value={kind.id} checked={channelType === kind.id} onChange={(event) => setChannelType(channelTypeSchema.parse(event.currentTarget.value))} />
        <strong>{kind.label}</strong><small>{kind.hint}</small>
      </label>)}
    </fieldset>
    <Field label="Ngành" hint="Chưa thấy ngành của bạn thì chọn Ngành khác." error={errors.industry}>{(props) => <select {...props} className="control" value={industry}
      onChange={(event) => { setIndustry(event.currentTarget.value); setErrors((old) => ({ ...old, industry: undefined })); }}>
      <option value="">Chọn ngành</option>
      {meta.data?.industries.map((row) => <option key={row.id} value={row.id}>{row.label}</option>)}
    </select>}</Field>
    <ErrorText error={save.error} />
    <div className="brand-survey-actions"><Button type="submit" variant="primary" pending={save.isPending}>Tiếp tục</Button></div>
  </form>;
}

type Step = { id: string; fields: BrandField[]; item?: boolean };

/** Only what is still empty, fixed when the questions open so that answering one does not move the rest. */
function stepsFor(profile: BrandProfile): Step[] {
  const main = mainItemField(profile.channelType);
  const empty = (field: BrandField) => !profile.fields.find((row) => row.field === field)?.answer;
  const all: Step[] = [
    { id: 'goal', fields: ['goals.goal'] }, { id: 'item', fields: [main], item: true }, { id: 'usp', fields: ['usp.usp'] },
    { id: 'audience', fields: ['audience.target'] }, { id: 'shoot', fields: ['resources.crew', 'resources.setting'] },
  ];
  return all.flatMap((step) => {
    if (step.item) return profile.dishes.some((row) => !row.archived) ? [] : [step];
    const fields = step.fields.filter(empty);
    return fields.length ? [{ ...step, fields }] : [];
  });
}

function Questions({ brandId, profile, onDone }: { brandId: string; profile: BrandProfile; onDone: () => void }) {
  const [steps] = useState(() => stepsFor(profile));
  const [at, setAt] = useState(0);
  const step = steps[at];
  const next = () => { if (at + 1 < steps.length) setAt(at + 1); else onDone(); };
  if (!step) return <div className="brand-survey">
    <p className="text-sm">Đội đã có đủ thông tin để bắt đầu.</p>
    <div className="brand-survey-actions"><Button variant="primary" onClick={onDone}>Vào trò chuyện</Button></div>
  </div>;
  const last = at + 1 === steps.length;
  const head = <p className="text-sm text-muted" role="status">Câu {at + 1}/{steps.length}. Trả lời ngắn cũng được, sửa lại lúc nào cũng được ở Hồ sơ.</p>;
  const rows = step.fields.flatMap((field) => profile.fields.filter((row) => row.field === field));
  return step.item
    ? <ItemStep key={step.id} brandId={brandId} profile={profile} head={head} last={last} next={next} />
    : <AnswerStep key={step.id} brandId={brandId} rows={rows} head={head} last={last} next={next} />;
}

function Actions({ pending, last, next }: { pending: boolean; last: boolean; next: () => void }) {
  return <div className="brand-survey-actions">
    <Button variant="ghost" disabled={pending} onClick={next}>Bỏ qua</Button>
    <Button type="submit" variant="primary" pending={pending}>{last ? 'Xong' : 'Tiếp tục'}</Button>
  </div>;
}

function AnswerStep({ brandId, rows, head, last, next }: { brandId: string; rows: ProfileField[]; head: ReactNode; last: boolean; next: () => void }) {
  const [texts, setTexts] = useState<Partial<Record<BrandField, string>>>({});
  const save = useProfileChange(brandId);
  return <form className="brand-survey" noValidate onSubmit={async (event) => {
    event.preventDefault();
    try {
      for (const row of rows) {
        const text = texts[row.field]?.trim();
        // Saved already on an earlier try of this screen: not sent again.
        if (text && text !== row.answer?.text) await save.mutateAsync({ path: `/answers/${row.field}`, method: 'PUT', body: { text, seenId: row.answer?.id ?? null } });
      }
      next();
    } catch { /* Shown below from save.error. */ }
  }}>
    {head}
    {rows.map((row, index) => <Field key={row.field} label={row.question} hint={row.hint ?? undefined}>{(props) => <textarea {...props} className="control" rows={rows.length > 1 ? 2 : 4}
      value={texts[row.field] ?? ''} maxLength={brandAnswerLimit} autoFocus={index === 0} onChange={(event) => { const { value } = event.currentTarget; setTexts((old) => ({ ...old, [row.field]: value })); }} />}</Field>)}
    <ErrorText error={save.error} />
    <Actions pending={save.isPending} last={last} next={next} />
  </form>;
}

/** The first thing to make posts about. It also answers the profile's own question about it. */
function ItemStep({ brandId, profile, head, last, next }: { brandId: string; profile: BrandProfile; head: ReactNode; last: boolean; next: () => void }) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<ItemKind>(usualItemKind(profile.channelType, profile.industry));
  const [invalid, setInvalid] = useState<string>();
  const save = useProfileChange(brandId, next);
  return <form className="brand-survey" noValidate onSubmit={(event) => {
    event.preventDefault();
    if (!name.trim()) { next(); return; }
    const checked = profileDishInputSchema.safeParse({ name, kind });
    if (!checked.success) { setInvalid(checked.error.issues[0]?.message); return; }
    save.mutate({ path: '/main-item', method: 'POST', body: checked.data });
  }}>
    {head}
    <Field label={profile.channelType === 'personal' ? 'Kênh của bạn nói về gì là chính?' : 'Bạn bán gì là chính?'} hint="Nêu một thứ trước, thêm những thứ khác ở Hồ sơ." error={invalid}>{(props) =>
      <input {...props} className="control" value={name} maxLength={120} autoFocus onChange={(event) => { setName(event.currentTarget.value); setInvalid(undefined); }} />}</Field>
    <Field label="Loại">{(props) => <select {...props} className="control" value={kind} onChange={(event) => setKind(itemKindSchema.parse(event.currentTarget.value))}>
      {itemKinds.map((value) => <option key={value} value={value}>{itemKindLabels[value]}</option>)}
    </select>}</Field>
    <ErrorText error={save.error} />
    <Actions pending={save.isPending} last={last} next={next} />
  </form>;
}
