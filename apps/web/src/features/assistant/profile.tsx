'use client';

import {
  brandProfileSchema, channelTypeSchema, itemKindLabels, itemKinds, itemKindSchema, profileAddressInputSchema, profileBasicsInputSchema, profileDishInputSchema, profileStoryInputSchema, subIndustryLabels, usualItemKind,
  type BrandProfile, type ItemKind, type ProfileAddress, type ProfileDish, type ProfileStory,
} from '@campaign/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { z } from 'zod';
import { Button, ErrorText, Field, Load, Modal, MoneyInput, TabStrip } from '@/components/ui';
import { api, ApiFailure } from '@/lib/api';
import { useApi, useMeta } from '@/lib/use-api';

export type ProfileTab = 'basics' | 'dishes' | 'addresses' | 'stories';
type Change = { path: string; method: 'POST' | 'PUT' | 'DELETE'; body?: unknown };
type Errors = Record<string, string | undefined>;

const price = new Intl.NumberFormat('vi-VN');
const kindLabels = { business: 'Doanh nghiệp, cửa hàng', personal: 'Kênh cá nhân' } as const;

/** What the team knows about the brand and makes posts from, edited by its members without leaving the chat. */
export function ProfileModal({ brandId, tab, setTab }: { brandId: string; tab: ProfileTab | null; setTab: (tab: ProfileTab | null) => void }) {
  return <Modal side open={tab !== null} setOpen={(open) => { if (!open) setTab(null); }} title="Hồ sơ"
    description="Đội làm bài dựa trên những thông tin này. Bài đã viết vẫn giữ thông tin lúc viết.">
    {tab && <ProfileBody brandId={brandId} tab={tab} setTab={setTab} />}
  </Modal>;
}

function ProfileBody({ brandId, tab, setTab }: { brandId: string; tab: ProfileTab; setTab: (tab: ProfileTab) => void }) {
  const path = `/brands/${brandId}/profile`;
  const query = useApi(path, brandProfileSchema);
  const data = query.data;
  const on = (rows: { archived: boolean }[]) => rows.filter((row) => !row.archived).length;
  const usualKind = data ? usualItemKind(data.channelType, data.industry) : 'dish';
  return <div className="profile-panel">
    <Load loading={query.isLoading} error={query.error} retry={() => void query.refetch()}>
      {data && <>
        <TabStrip label="Các mục hồ sơ" value={tab} onChange={setTab} items={[
          { id: 'basics', label: 'Thông tin' }, { id: 'dishes', label: itemKindLabels[usualKind], count: on(data.dishes) },
          { id: 'addresses', label: 'Địa chỉ', count: on(data.addresses) }, { id: 'stories', label: 'Chuyện', count: data.stories.length },
        ]} />
        {tab === 'basics' && <Basics key={data.version} brandId={brandId} profile={data} />}
        {tab === 'dishes' && <Dishes brandId={brandId} rows={data.dishes} usualKind={usualKind} />}
        {tab === 'addresses' && <Addresses brandId={brandId} rows={data.addresses} brandName={data.name} />}
        {tab === 'stories' && <Stories brandId={brandId} rows={data.stories} />}
      </>}
    </Load>
  </div>;
}

/** Every change answers with the whole profile, so the lists update at once; screens that show the same data reload. */
function useProfileChange(brandId: string, onDone?: () => void) {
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

function FormActions({ pending, close, error }: { pending: boolean; close: () => void; error: unknown }) {
  return <><ErrorText error={error} /><div className="profile-actions">
    <Button variant="ghost" disabled={pending} onClick={close}>Huỷ</Button><Button type="submit" variant="primary" pending={pending}>Lưu</Button>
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
    <Field label="Ghi chú" hint="Điều đội nên biết, ví dụ nguyên liệu hoặc phục vụ cho ai. Không bắt buộc." error={errors.note}>{(props) => <input {...props} className="control" value={note} maxLength={300} onChange={(e) => setNote(e.currentTarget.value)} />}</Field>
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
