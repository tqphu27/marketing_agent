'use client';

import {
  brandAnswerLimit, brandFieldGroupOf, brandFieldLabels, brandProfileSchema, linksInputSchema, profileAnswerInputSchema, profilePartLabels, profileParts, profileProgress, profileVoiceInputSchema, channelTypeSchema, itemKindLabels, itemKinds, itemKindSchema, profileAddressInputSchema, profileBasicsInputSchema, profileDishInputSchema, profileStoryInputSchema, subIndustryLabels, usualItemKind,
  type BrandFieldGroup, type BrandProfile, type ItemKind, type ProfileField, type ProfilePart, type VoicePayload, type ProfileAddress, type ProfileDish, type ProfileStory,
} from '@campaign/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Link as LinkIcon, Plus } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import type { z } from 'zod';
import { useMedia } from '@/components/page-actions';
import { Button, ErrorText, Field, Load, Modal, MoneyInput, TabStrip } from '@/components/ui';
import { api, ApiFailure } from '@/lib/api';
import { useApi, useMeta } from '@/lib/use-api';

/** Where the panel is: the list of parts, or one part; "Dữ kiện" and "Mong muốn và chất liệu" have pages of their own. */
export type ProfileView = 'overview' | 'basics' | 'dishes' | 'addresses' | 'contact' | 'goals' | 'stories' | 'usp' | 'resources' | 'audience' | 'voice';
type Change = { path: string; method: 'POST' | 'PUT' | 'DELETE'; body?: unknown };
type Errors = Record<string, string | undefined>;

const price = new Intl.NumberFormat('vi-VN');
const kindLabels = { business: 'Doanh nghiệp, cửa hàng', personal: 'Kênh cá nhân' } as const;

const partOf: Record<Exclude<ProfileView, 'overview'>, ProfilePart> = {
  basics: 'facts', dishes: 'facts', addresses: 'facts', contact: 'facts', goals: 'goals', stories: 'goals', usp: 'usp', resources: 'resources', audience: 'audience', voice: 'voice',
};
const firstView: Record<ProfilePart, ProfileView> = { facts: 'basics', goals: 'goals', usp: 'usp', resources: 'resources', audience: 'audience', voice: 'voice' };
const partHints: Record<ProfilePart, string> = {
  facts: 'Tên, ngành, thứ bạn bán hoặc nói tới, địa chỉ, liên hệ',
  goals: 'Vì sao bạn làm kênh, và những chuyện có thật',
  usp: 'Vì sao khách chọn bạn',
  resources: 'Ai quay, quay ở đâu, làm được bao nhiêu',
  audience: 'Bạn muốn ai xem, họ đang cần gì',
  voice: 'Cách xưng hô và nói chuyện trong bài',
};

/** What the team knows about the brand and makes posts from, edited by its members without leaving the chat. */
export function ProfileModal({ brandId, view, setView, pageHref }: { brandId: string; pageHref: string; view: ProfileView | null; setView: (view: ProfileView | null) => void }) {
  return <Modal side open={view !== null} setOpen={(open) => { if (!open) setView(null); }} title="Hồ sơ"
    description="Đội làm bài dựa trên những thông tin này. Bài đã viết vẫn giữ thông tin lúc viết.">
    {view && <ProfileBody brandId={brandId} view={view} setView={setView} />}
    {view === 'overview' && <Link className="inline-link" href={pageHref}>Mở trang Hồ sơ đầy đủ</Link>}
  </Modal>;
}

/** The page: the six parts stay on the left and the open one on the right; on phones they take turns, as in the panel. */
export function ProfilePage({ brandId }: { brandId: string }) {
  const [view, setView] = useState<ProfileView>('overview');
  return <ProfileBody page brandId={brandId} view={view} setView={setView} />;
}

function ProfileBody({ brandId, view: chosen, setView, page = false }: { brandId: string; view: ProfileView; setView: (view: ProfileView) => void; page?: boolean }) {
  const path = `/brands/${brandId}/profile`;
  const wide = useMedia('(min-width: 1024px)');
  const query = useApi(path, brandProfileSchema);
  const data = query.data;
  const { refetch } = query;
  // What the links say arrives by itself.
  useEffect(() => {
    if (!data?.readingLinks) return;
    const timer = setInterval(() => void refetch(), 3000);
    return () => clearInterval(timer);
  }, [data?.readingLinks, refetch]);
  const split = page && wide;
  const view = split && chosen === 'overview' ? 'basics' : chosen;
  const on = (rows: { archived: boolean }[]) => rows.filter((row) => !row.archived).length;
  const usualKind = data ? usualItemKind(data.channelType, data.industry) : 'dish';
  const part = view === 'overview' ? null : partOf[view];
  const answers = (group: BrandFieldGroup) => data && <Answers brandId={brandId} rows={data.fields.filter((row) => brandFieldGroupOf(row.field) === group)} />;
  return <div className={page ? 'profile-panel profile-page' : 'profile-panel'} data-split={split || undefined}>
    <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
      {data && (split || !part) && <Overview brandId={brandId} profile={data} current={split ? part : null} open={(next) => setView(firstView[next])} />}
      {data && part && <section className="profile-open" aria-label={profilePartLabels[part]}>
        <div className="profile-part-head">
          {!split && <Button variant="ghost" onClick={() => setView('overview')}><ChevronLeft className="size-4" aria-hidden />Tất cả</Button>}
          <h3>{profilePartLabels[part]}</h3>
        </div>
        {part === 'facts' && <TabStrip label="Các mục dữ kiện" value={view} onChange={setView} items={[
          { id: 'basics', label: 'Thông tin' }, { id: 'dishes', label: itemKindLabels[usualKind], count: on(data.dishes) },
          { id: 'addresses', label: 'Địa chỉ', count: on(data.addresses) }, { id: 'contact', label: 'Liên hệ' },
        ]} />}
        {part === 'goals' && <TabStrip label="Các mục chất liệu" value={view} onChange={setView} items={[
          { id: 'goals', label: 'Câu hỏi' }, { id: 'stories', label: 'Chuyện thật', count: data.stories.length },
        ]} />}
        {view === 'basics' && <Basics key={data.version} brandId={brandId} profile={data} />}
        {view === 'dishes' && <Dishes brandId={brandId} rows={data.dishes} usualKind={usualKind} />}
        {view === 'addresses' && <Addresses brandId={brandId} rows={data.addresses} brandName={data.name} />}
        {view === 'stories' && <Stories brandId={brandId} rows={data.stories} />}
        {view === 'contact' && answers('facts')}
        {(view === 'goals' || view === 'usp' || view === 'resources' || view === 'audience') && <div key={view}>{answers(view)}</div>}
        {view === 'voice' && <Voice key={data.voice?.version ?? 0} brandId={brandId} profile={data} />}
      </section>}
    </Load>
  </div>;
}

/** The six parts with how much of each is filled in; one button leads to the first that still misses something needed. */
function Overview({ brandId, profile, current, open }: { brandId: string; profile: BrandProfile; current: ProfilePart | null; open: (part: ProfilePart) => void }) {
  const progress = profileProgress(profile);
  const missing = profileParts.reduce((sum, part) => sum + progress[part].missing, 0);
  const next = profileParts.find((part) => progress[part].missing > 0);
  const waiting = profile.fields.filter((row) => row.proposal);
  return <div className="profile-overview">
    {next ? <div className="profile-next">
      <p>Còn {missing} câu quan trọng chưa trả lời. Trả lời rồi bài sẽ sát với bạn hơn.</p>
      <Button variant={current ? 'secondary' : 'primary'} onClick={() => open(next)}>Điền tiếp</Button>
    </div> : <p className="text-sm text-muted">Đội đã có đủ những điều quan trọng. Bạn sửa phần nào cũng được, lúc nào cũng được.</p>}
    {profile.canEdit && <LinkFill brandId={brandId} reading={profile.readingLinks} />}
    <ul>{profileParts.map((part) => {
      const { done, total } = progress[part];
      const asks = waiting.filter((row) => brandFieldGroupOf(row.field) === part).length;
      return <li key={part}><button type="button" className="profile-part" aria-current={current === part || undefined} onClick={() => open(part)}>
        <span><strong>{profilePartLabels[part]}</strong><small>{partHints[part]}</small>{asks > 0 && <small>{asks} điều chờ bạn xác nhận</small>}</span>
        <span className="profile-count">đã có {done}/{total}</span><ChevronRight className="size-4" aria-hidden />
      </button></li>;
    })}</ul>
  </div>;
}

/** "Điền từ link": the team reads the brand's own pages; everything it finds waits for a yes, here and on a card in the chat. */
function LinkFill({ brandId, reading }: { brandId: string; reading: boolean }) {
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const send = useProfileChange(brandId, () => { setOpen(false); setText(''); setSent(true); });
  if (reading) return <p className="text-sm text-muted" role="status">Đội đang đọc link của bạn. Bạn cứ làm việc khác, xong đội sẽ báo trong trò chuyện.</p>;
  if (!open) return <div className="profile-link">
    <Button variant="secondary" onClick={() => setOpen(true)}><LinkIcon className="size-4" aria-hidden />Điền từ link</Button>
    <p className="text-sm text-muted" role="status">{sent ? 'Đội đọc xong rồi. Kết quả ở trong trò chuyện.' : 'Có sẵn website hay trang bán hàng? Đội đọc giúp rồi để bạn chọn điều đúng.'}</p>
  </div>;
  return <form className="profile-form" noValidate onSubmit={(event) => {
    event.preventDefault();
    const checked = linksInputSchema.safeParse({ links: text.split(/\s+/).filter(Boolean) });
    if (!checked.success) { setError(checked.error.issues[0]?.message); return; }
    setError(undefined);
    send.mutate({ path: '/links', method: 'POST', body: checked.data });
  }}>
    <Field label="Link trang của bạn" hint="Tối đa 5 link, mỗi link một dòng. Website thường đọc được nhiều nhất; Facebook, Instagram, TikTok hay bắt đăng nhập nên có thể không đọc được." error={error}>{(props) =>
      <textarea {...props} className="control" rows={3} value={text} autoFocus placeholder="https://" onChange={(e) => setText(e.currentTarget.value)} />}</Field>
    <FormActions submit="Đọc link" pending={send.isPending} close={() => setOpen(false)} error={send.error} />
  </form>;
}

/** Questions of one part: answered, still empty, and those that may stay empty. One form is open at a time. */
function Answers({ brandId, rows }: { brandId: string; rows: ProfileField[] }) {
  const [editing, setEditing] = useState<string | null>(null);
  const settle = useProfileChange(brandId);
  const asked = rows.filter((row) => !row.optional || row.required);
  const extra = rows.filter((row) => row.optional && !row.required);
  const row = (item: ProfileField) => <li key={item.field}>
    {editing === item.field ? <AnswerForm brandId={brandId} item={item} close={() => setEditing(null)} /> : <div className="profile-row">
      <div><strong>{item.question}</strong>
        {item.answer ? <p className="profile-answer">{item.answer.text}</p> : <small>{item.required ? 'Chưa có, đội cần câu này' : 'Chưa có'}</small>}</div>
      <div className="profile-row-actions"><Button variant="ghost" aria-label={`${item.answer ? 'Sửa' : 'Trả lời'}: ${brandFieldLabels[item.field]}`} onClick={() => setEditing(item.field)}>{item.answer ? 'Sửa' : 'Trả lời'}</Button></div>
    </div>}
    {item.proposal && editing !== item.field && <div className="profile-proposal">
      <p><small>Đội ghi được, chờ bạn xác nhận</small>{item.proposal.text}</p>
      <div className="profile-row-actions">
        <Button variant="ghost" disabled={settle.isPending} onClick={() => settle.mutate({ path: `/proposals/${item.proposal?.id}/reject`, method: 'POST' })}>Không đúng</Button>
        <Button variant="secondary" disabled={settle.isPending} onClick={() => settle.mutate({ path: `/proposals/${item.proposal?.id}/confirm`, method: 'POST' })}>Đúng</Button>
      </div>
    </div>}
  </li>;
  return <div className="profile-list">
    <ErrorText error={settle.error} />
    <ul>{asked.map(row)}</ul>
    {extra.length > 0 && <section><h3>Không bắt buộc</h3><ul>{extra.map(row)}</ul></section>}
  </div>;
}

function AnswerForm({ brandId, item, close }: { brandId: string; item: ProfileField; close: () => void }) {
  const [text, setText] = useState(item.answer?.text ?? '');
  const [error, setError] = useState<string>();
  const save = useProfileChange(brandId, close);
  return <form className="profile-form" data-inline="" noValidate onSubmit={(event) => {
    event.preventDefault();
    const checked = profileAnswerInputSchema.safeParse({ text, seenId: item.answer?.id ?? null });
    if (!checked.success) { setError(checked.error.issues[0]?.message); return; }
    setError(undefined);
    save.mutate({ path: `/answers/${item.field}`, method: 'PUT', body: checked.data });
  }}>
    <Field label={item.question} hint={item.hint ?? undefined} error={error}>{(props) => <textarea {...props} className="control" rows={4} value={text} maxLength={brandAnswerLimit} autoFocus
      onChange={(e) => setText(e.currentTarget.value)} />}</Field>
    <FormActions pending={save.isPending} close={close} error={save.error} />
  </form>;
}

const voiceFields: { field: keyof VoicePayload; label: string; hint?: string; max: number; needed?: string }[] = [
  { field: 'selfPronoun', label: 'Tự xưng là', hint: 'Ví dụ: mình, tụi mình, cô.', max: 20, needed: 'Nhập cách tự xưng.' },
  { field: 'audiencePronoun', label: 'Gọi người xem là', hint: 'Ví dụ: bạn, cả nhà, mấy đứa.', max: 20, needed: 'Nhập cách gọi người xem.' },
  { field: 'greeting', label: 'Lời chào', hint: 'Câu mở đầu quen thuộc của bạn.', max: 120, needed: 'Nhập lời chào.' },
  { field: 'language', label: 'Cách nói', hint: 'Ví dụ: giọng miền Nam, câu ngắn, ít tiếng lóng.', max: 300 },
  { field: 'emotion', label: 'Cảm xúc', hint: 'Ví dụ: ấm áp, hài hước, điềm đạm.', max: 300 },
  { field: 'closing', label: 'Cách kết', max: 300 },
  { field: 'intro', label: 'Cách giới thiệu', max: 300 },
  { field: 'catchphrases', label: 'Câu quen dùng', max: 300 },
  { field: 'avoidWords', label: 'Từ không dùng', max: 300 },
  { field: 'feedback', label: 'Khi góp ý hay nhắc nhở', max: 300 },
  { field: 'length', label: 'Độ dài câu', max: 300 },
];

function Voice({ brandId, profile }: { brandId: string; profile: BrandProfile }) {
  const saved = profile.voice?.payload;
  const [values, setValues] = useState<Partial<Record<keyof VoicePayload, string>>>(saved ?? {});
  const [errors, setErrors] = useState<Errors>({});
  const save = useProfileChange(brandId);
  const changed = voiceFields.some(({ field }) => (values[field]?.trim() ?? '') !== (saved?.[field] ?? ''));
  return <form className="profile-form" data-inline="" noValidate onSubmit={(event) => {
    event.preventDefault();
    const empty = voiceFields.filter(({ field, needed }) => needed && !values[field]?.trim());
    if (empty.length) { setErrors(Object.fromEntries(empty.map(({ field, needed }) => [field, needed]))); return; }
    const payload = Object.fromEntries(voiceFields.flatMap(({ field }) => values[field]?.trim() ? [[field, values[field].trim()]] : []));
    const checked = profileVoiceInputSchema.safeParse({ payload, version: profile.voice?.version ?? 0 });
    if (!checked.success) { setErrors(Object.fromEntries(checked.error.issues.map((issue) => [String(issue.path[1]), 'Bạn viết ngắn lại giúp mình.']))); return; }
    setErrors({});
    save.mutate({ path: '/voice', method: 'PUT', body: checked.data });
  }}>
    <p className="text-sm text-muted">Chưa điền thì đội dùng giọng trung tính. Bài viết từ lần sau sẽ theo giọng này.</p>
    {voiceFields.map(({ field, label, hint, max, needed }) => <Field key={field} label={needed ? label : `${label} (không bắt buộc)`} hint={hint} error={errors[field]}>{(props) =>
      <input {...props} className="control" value={values[field] ?? ''} maxLength={max} onChange={(e) => { const { value } = e.currentTarget; setValues((old) => ({ ...old, [field]: value })); }} />}</Field>)}
    <ErrorText error={save.error} />
    <div className="profile-actions"><Button type="submit" variant="primary" disabled={!changed} pending={save.isPending}>Lưu</Button></div>
  </form>;
}

/** Every change answers with the whole profile, so the lists update at once; screens that show the same data reload. */
export function useProfileChange(brandId: string, onDone?: () => void) {
  const client = useQueryClient();
  const path = `/brands/${brandId}/profile`;
  return useMutation({
    mutationFn: (change: Change) => api(path + change.path, { method: change.method, body: change.body, schema: brandProfileSchema }),
    onSuccess: (next) => {
      client.setQueryData<BrandProfile>([path], next);
      for (const key of [`/brands/${brandId}/chat`, `/brands/${brandId}/idea-options`, '/me/brands', '/brand/profile', '/brand/branches']) void client.invalidateQueries({ queryKey: [key] });
      onDone?.();
    },
    onError: (error) => { if (error instanceof ApiFailure && (error.status === 409 || error.status === 404)) void client.invalidateQueries({ queryKey: [path] }); },
  });
}

/** The first message for each field, by its name. */
function errorsOf(error: z.ZodError): Errors {
  const found: Errors = {};
  for (const issue of error.issues) found[String(issue.path[0])] ??= issue.message;
  return found;
}

function Basics({ brandId, profile }: { brandId: string; profile: BrandProfile }) {
  const meta = useMeta();
  const [name, setName] = useState(profile.name);
  const [channelType, setChannelType] = useState(profile.channelType);
  const [industry, setIndustry] = useState(profile.industry);
  const [subIndustry, setSubIndustry] = useState(profile.subIndustry ?? '');
  const [errors, setErrors] = useState<Errors>({});
  const save = useProfileChange(brandId);
  const industries = meta.data?.industries ?? [];
  const kinds = { ...subIndustryLabels[industry] };
  if (profile.subIndustry && industry === profile.industry) kinds[profile.subIndustry] ??= profile.subIndustry;
  const changed = name.trim() !== profile.name || channelType !== profile.channelType || industry !== profile.industry || (subIndustry || null) !== profile.subIndustry;
  return <form className="profile-form" noValidate onSubmit={(event) => {
    event.preventDefault();
    const checked = profileBasicsInputSchema.safeParse({ name, channelType, industry, subIndustry: subIndustry || null, version: profile.version });
    if (!checked.success) { setErrors(errorsOf(checked.error)); return; }
    setErrors({});
    save.mutate({ path: '', method: 'PUT', body: checked.data });
  }}>
    <Field label="Tên" error={errors.name}>{(props) => <input {...props} className="control" value={name} maxLength={120} onChange={(e) => setName(e.currentTarget.value)} />}</Field>
    <Field label="Loại kênh" hint="Đội dựa vào đây để chọn cách kể hợp với thương hiệu hoặc với riêng bạn.">{(props) => <select {...props} className="control" value={channelType}
      onChange={(e) => setChannelType(channelTypeSchema.parse(e.currentTarget.value))}>
      {(['business', 'personal'] as const).map((kind) => <option key={kind} value={kind}>{kindLabels[kind]}</option>)}
    </select>}</Field>
    {industries.length > 1 && <Field label="Ngành" error={errors.industry}>{(props) => <select {...props} className="control" value={industry}
      onChange={(e) => { setIndustry(e.currentTarget.value); setSubIndustry(''); }}>
      {industries.map((row) => <option key={row.id} value={row.id}>{row.label}</option>)}
    </select>}</Field>}
    {Object.keys(kinds).length > 0 && <Field label="Loại hình">{(props) => <select {...props} className="control" value={subIndustry} onChange={(e) => setSubIndustry(e.currentTarget.value)}>
      <option value="">Chưa chọn</option>
      {Object.entries(kinds).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
    </select>}</Field>}
    <ErrorText error={save.error} />
    <div className="profile-actions">
      {save.isSuccess && !changed && <span className="text-sm text-muted" role="status">Đã lưu</span>}
      <Button type="submit" variant="primary" disabled={!changed} pending={save.isPending}>Lưu</Button>
    </div>
  </form>;
}

/** A list with one open form at a time: `editing` is a row's id, 'new', or null. */
function ProfileList<T extends { id: string; archived?: boolean }>({ rows, empty, add, hidden, form, row, actions }: {
  rows: T[]; empty: string; add: string; hidden?: string;
  form: (current: T | undefined, close: () => void) => ReactNode; row: (item: T) => ReactNode;
  actions: (item: T, edit: () => void) => ReactNode;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const close = () => setEditing(null);
  const open = rows.filter((item) => !item.archived);
  const dropped = rows.filter((item) => item.archived);
  return <div className="profile-list">
    {editing === 'new' ? form(undefined, close)
      : <Button variant={editing ? 'ghost' : 'secondary'} className="justify-self-start" onClick={() => setEditing('new')}><Plus className="size-4" aria-hidden />{add}</Button>}
    {!open.length && editing !== 'new' && <p className="text-sm text-muted">{empty}</p>}
    {open.length > 0 && <ul>{open.map((item) => <li key={item.id}>
      {editing === item.id ? form(item, close) : <div className="profile-row"><div>{row(item)}</div><div className="profile-row-actions">{actions(item, () => setEditing(item.id))}</div></div>}
    </li>)}</ul>}
    {dropped.length > 0 && <section><h3>{hidden}</h3>
      <ul>{dropped.map((item) => <li key={item.id}><div className="profile-row" data-off=""><div>{row(item)}</div><div className="profile-row-actions">{actions(item, () => undefined)}</div></div></li>)}</ul>
    </section>}
  </div>;
}

/** Hiding can be undone, so it happens at once; deleting cannot, so it asks in place first. */
function Remove({ what, word, confirm, pending, onRemove }: { what: string; word: string; confirm: boolean; pending: boolean; onRemove: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <Button variant="ghost" pending={pending} aria-label={`${word} ${what}`} onClick={() => confirm ? setAsking(true) : onRemove()}>{word}</Button>;
  return <><Button variant="ghost" disabled={pending} onClick={() => setAsking(false)}>Giữ lại</Button>
    <Button variant="destructive" autoFocus pending={pending} aria-label={`Xoá hẳn ${what}`} onClick={onRemove}>Xoá hẳn</Button></>;
}

const postCount = (posts: number) => posts ? ` · ${posts} bài` : '';

function FormActions({ pending, close, error, submit }: { pending: boolean; close: () => void; error: unknown; /** A form beside the screen's own main button says its action in a quieter one. */ submit?: string }) {
  return <><ErrorText error={error} /><div className="profile-actions">
    <Button variant="ghost" disabled={pending} onClick={close}>Huỷ</Button><Button type="submit" variant={submit ? 'secondary' : 'primary'} pending={pending}>{submit ?? 'Lưu'}</Button>
  </div></>;
}

function Dishes({ brandId, rows, usualKind }: { brandId: string; rows: ProfileDish[]; usualKind: ItemKind }) {
  const change = useProfileChange(brandId);
  const busy = (id: string) => change.isPending && Boolean(change.variables?.path.includes(id));
  return <><ErrorText error={change.error} />
    <ProfileList rows={rows} add={`Thêm ${itemKindLabels[usualKind].toLowerCase()}`} hidden="Không dùng nữa"
      empty="Chưa có gì. Thêm món, sản phẩm, dịch vụ hoặc chủ đề bạn muốn nói tới; đội cần ít nhất một mục để lên bài."
      form={(item, close) => <DishForm brandId={brandId} item={item} usualKind={usualKind} close={close} />}
      row={(item) => <><strong>{item.name}</strong><small>{itemKindLabels[item.kind]}{item.priceVnd === null ? '' : ` · ${price.format(item.priceVnd)} đ`}{postCount(item.posts)}</small>{item.note && <small>{item.note}</small>}</>}
      actions={(item, edit) => item.archived
        ? <Button variant="ghost" pending={busy(item.id)} aria-label={`Dùng lại ${item.name}`} onClick={() => change.mutate({ path: `/dishes/${item.id}/restore`, method: 'POST' })}>Dùng lại</Button>
        : <><Button variant="ghost" aria-label={`Sửa ${item.name}`} onClick={edit}>Sửa</Button>
          <Remove what={item.name} word={item.posts ? 'Ngừng dùng' : 'Xoá'} confirm={!item.posts} pending={busy(item.id)} onRemove={() => change.mutate({ path: `/dishes/${item.id}`, method: 'DELETE' })} /></>} />
  </>;
}

function DishForm({ brandId, item, usualKind, close }: { brandId: string; item?: ProfileDish; usualKind: ItemKind; close: () => void }) {
  const [name, setName] = useState(item?.name ?? '');
  const [kind, setKind] = useState<ItemKind>(item?.kind ?? usualKind);
  const [priceVnd, setPriceVnd] = useState(item?.priceVnd ?? 0);
  const [note, setNote] = useState(item?.note ?? '');
  const [errors, setErrors] = useState<Errors>({});
  const save = useProfileChange(brandId, close);
  return <form className="profile-form" data-inline="" noValidate onSubmit={(event) => {
    event.preventDefault();
    const checked = profileDishInputSchema.safeParse({ name, kind, priceVnd: priceVnd || null, note: note || null });
    if (!checked.success) { setErrors(errorsOf(checked.error)); return; }
    setErrors({});
    save.mutate({ path: item ? `/dishes/${item.id}` : '/dishes', method: item ? 'PUT' : 'POST', body: checked.data });
  }}>
    <Field label="Loại">{(props) => <select {...props} className="control" value={kind} onChange={(e) => setKind(itemKindSchema.parse(e.currentTarget.value))}>
      {itemKinds.map((value) => <option key={value} value={value}>{itemKindLabels[value]}</option>)}
    </select>}</Field>
    <Field label={`Tên ${itemKindLabels[kind].toLowerCase()}`} error={errors.name}>{(props) => <input {...props} className="control" value={name} maxLength={120} autoFocus onChange={(e) => setName(e.currentTarget.value)} />}</Field>
    {kind !== 'topic' && <Field label="Giá" hint="Để trống nếu không có giá cố định. Bài sẽ không nhắc tới giá." error={errors.priceVnd}>{(props) => <MoneyInput {...props} value={priceVnd} onChange={setPriceVnd} />}</Field>}
    <Field label="Ghi chú" hint="Điều đội nên biết, ví dụ làm từ gì, mất bao lâu hoặc dành cho ai. Không bắt buộc." error={errors.note}>{(props) => <input {...props} className="control" value={note} maxLength={300} onChange={(e) => setNote(e.currentTarget.value)} />}</Field>
    <FormActions pending={save.isPending} close={close} error={save.error} />
  </form>;
}

function Addresses({ brandId, rows, brandName }: { brandId: string; rows: ProfileAddress[]; brandName: string }) {
  const change = useProfileChange(brandId);
  const busy = (id: string) => change.isPending && Boolean(change.variables?.path.includes(id));
  return <><ErrorText error={change.error} />
    <ProfileList rows={rows} add="Thêm địa chỉ" empty="Chưa có địa chỉ nào. Không bắt buộc: không có thì bài không nhắc nơi ghé." hidden="Không dùng nữa"
      form={(item, close) => <AddressForm brandId={brandId} item={item} brandName={brandName} close={close} />}
      row={(item) => <><strong>{item.name}</strong><small>{item.address}{postCount(item.posts)}</small></>}
      actions={(item, edit) => item.archived
        ? <Button variant="ghost" pending={busy(item.id)} aria-label={`Dùng lại ${item.address}`} onClick={() => change.mutate({ path: `/addresses/${item.id}/restore`, method: 'POST' })}>Dùng lại</Button>
        : <><Button variant="ghost" aria-label={`Sửa ${item.address}`} onClick={edit}>Sửa</Button>
          <Remove what={item.address} word={item.posts ? 'Ngừng dùng' : 'Xoá'} confirm={!item.posts} pending={busy(item.id)} onRemove={() => change.mutate({ path: `/addresses/${item.id}`, method: 'DELETE' })} /></>} />
  </>;
}

function AddressForm({ brandId, item, brandName, close }: { brandId: string; item?: ProfileAddress; brandName: string; close: () => void }) {
  const meta = useMeta();
  const [name, setName] = useState(item?.name ?? brandName);
  const [address, setAddress] = useState(item?.address ?? '');
  const [areaCode, setAreaCode] = useState(item?.areaCode ?? '');
  const [errors, setErrors] = useState<Errors>({});
  const save = useProfileChange(brandId, close);
  return <form className="profile-form" data-inline="" noValidate onSubmit={(event) => {
    event.preventDefault();
    const checked = profileAddressInputSchema.safeParse({ name, address, areaCode });
    if (!checked.success) { setErrors(errorsOf(checked.error)); return; }
    setErrors({});
    save.mutate({ path: item ? `/addresses/${item.id}` : '/addresses', method: item ? 'PUT' : 'POST', body: checked.data });
  }}>
    <Field label="Địa chỉ" error={errors.address}>{(props) => <input {...props} className="control" value={address} maxLength={500} autoFocus autoComplete="street-address" onChange={(e) => setAddress(e.currentTarget.value)} />}</Field>
    <Field label="Khu vực" error={errors.areaCode}>{(props) => <select {...props} className="control" value={areaCode} onChange={(e) => setAreaCode(e.currentTarget.value)}>
      <option value="">Chọn khu vực</option>
      {meta.data?.areas.map((area) => <option key={area.id} value={area.id}>{area.label}</option>)}
    </select>}</Field>
    <Field label="Tên gọi" hint="Để phân biệt khi có nhiều địa chỉ." error={errors.name}>{(props) => <input {...props} className="control" value={name} maxLength={180} onChange={(e) => setName(e.currentTarget.value)} />}</Field>
    <FormActions pending={save.isPending} close={close} error={save.error} />
  </form>;
}

function Stories({ brandId, rows }: { brandId: string; rows: ProfileStory[] }) {
  const change = useProfileChange(brandId);
  return <><ErrorText error={change.error} />
    <ProfileList rows={rows} add="Thêm chuyện" empty="Chưa có chuyện nào. Kể một chuyện thật để bài có hồn hơn; đội không tự nghĩ ra chuyện."
      form={(item, close) => <StoryForm brandId={brandId} item={item} close={close} />}
      row={(item) => <><p className="profile-story">{item.text}</p><small>{item.usedFor ? `Dùng cho bài: ${item.usedFor}` : 'Chưa dùng cho bài nào'}</small></>}
      actions={(item, edit) => <><Button variant="ghost" onClick={edit}>Sửa</Button>
        <Remove what="chuyện này" word="Xoá" confirm pending={change.isPending && Boolean(change.variables?.path.includes(item.id))} onRemove={() => change.mutate({ path: `/stories/${item.id}`, method: 'DELETE' })} /></>} />
  </>;
}

function StoryForm({ brandId, item, close }: { brandId: string; item?: ProfileStory; close: () => void }) {
  const [text, setText] = useState(item?.text ?? '');
  const [errors, setErrors] = useState<Errors>({});
  const save = useProfileChange(brandId, close);
  return <form className="profile-form" data-inline="" noValidate onSubmit={(event) => {
    event.preventDefault();
    const checked = profileStoryInputSchema.safeParse({ text });
    if (!checked.success) { setErrors(errorsOf(checked.error)); return; }
    setErrors({});
    save.mutate({ path: item ? `/stories/${item.id}` : '/stories', method: item ? 'PUT' : 'POST', body: checked.data });
  }}>
    <Field label="Chuyện thật" hint="Kể như nói với bạn bè. Không cần ghi giá, số điện thoại hay địa chỉ." error={errors.text}>{(props) => <textarea {...props} className="control" rows={6} value={text} maxLength={2000} autoFocus
      onChange={(e) => setText(e.currentTarget.value)} />}</Field>
    <FormActions pending={save.isPending} close={close} error={save.error} />
  </form>;
}
