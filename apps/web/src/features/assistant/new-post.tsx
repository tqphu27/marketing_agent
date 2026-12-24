'use client';

import { brandAnswerLimit, autoIdeaInputSchema, autoIdeaResponseSchema, ideaOptionsSchema, itemKindLabels, itemKindSchema, itemKinds, newIdeaInputSchema, newIdeaResponseSchema, type IdeaOptions, type ItemKind } from '@campaign/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button, ErrorText, Field, Load, Modal, MoneyInput } from '@/components/ui';
import { api } from '@/lib/api';
import { useApi, useMeta } from '@/lib/use-api';

const NEW = 'new';
const NONE = 'none';
const price = new Intl.NumberFormat('vi-VN');
type Errors = Partial<Record<'menuItemId' | 'dishName' | 'priceVnd' | 'branchId' | 'address' | 'areaCode' | 'keyMessage', string>>;

/** "Làm bài mới" in the chat: the team picks and starts a post by itself, or makes the one the member has in mind. */
export function NewPostButton({ brandId, disabled }: { brandId: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return <NewPostModal brandId={brandId} open={open} setOpen={setOpen}
    trigger={<Button variant="secondary" className="ai-new-post" disabled={disabled}><Plus className="size-4" aria-hidden />Làm bài mới</Button>} />;
}

/** What /lên bài already says: the item picked with @ and the words typed after the command. */
export type NewPostStart = { itemId?: string; about?: string };

export function NewPostModal({ brandId, open, setOpen, start, trigger }: { brandId: string; open: boolean; setOpen: (open: boolean) => void; start?: NewPostStart; trigger?: ReactNode }) {
  return <Modal open={open} setOpen={setOpen} title="Làm bài mới" description="Mình lập kế hoạch rồi gửi bạn duyệt trong chat. Chưa trừ credit." trigger={trigger}>
    {open && <NewPostForm brandId={brandId} start={start} onDone={() => setOpen(false)} />}
  </Modal>;
}

function NewPostForm({ brandId, start, onDone }: { brandId: string; start?: NewPostStart; onDone: () => void }) {
  const options = useApi(`/brands/${brandId}/idea-options`, ideaOptionsSchema);
  return <Load loading={options.isLoading} error={options.error} retry={() => void options.refetch()}>
    {options.data && <Form brandId={brandId} options={options.data} start={start} onDone={onDone} />}
  </Load>;
}

function Form({ brandId, options, start, onDone }: { brandId: string; options: IdeaOptions; start?: NewPostStart; onDone: () => void }) {
  const client = useQueryClient();
  const meta = useMeta();
  const [menu, setMenu] = useState(options.menuItems.find((item) => item.id === start?.itemId)?.id ?? options.menuItems[0]?.id ?? NEW);
  const [dishName, setDishName] = useState('');
  const [kind, setKind] = useState<ItemKind>(options.usualKind);
  const [priceVnd, setPriceVnd] = useState(0);
  const [branch, setBranch] = useState(options.branches[0]?.id ?? NONE);
  const [address, setAddress] = useState('');
  const [areaCode, setAreaCode] = useState('');
  const [placing, setPlacing] = useState(options.branches.length > 1);
  // Off: the team reads the profile and past posts and picks everything; only something to post about is asked for when nothing is on file.
  const [owning, setOwning] = useState(Boolean(start?.itemId || start?.about));
  const [own, setOwn] = useState(start?.about?.slice(0, 200) ?? '');
  const [told, setTold] = useState<Partial<Record<IdeaOptions['ask'][number]['field'], string>>>({});
  const [errors, setErrors] = useState<Errors>({});
  const create = useMutation({
    mutationFn: (body: unknown) => (owning
      ? api(`/brands/${brandId}/ideas`, { method: 'POST', body, schema: newIdeaResponseSchema })
      : api(`/brands/${brandId}/ideas/auto`, { method: 'POST', body, schema: autoIdeaResponseSchema })),
    onSuccess: async () => {
      await Promise.all(['chat', 'todos', 'week', 'idea-options', 'profile'].map((part) => client.invalidateQueries({ queryKey: [`/brands/${brandId}/${part}`] })));
      onDone();
    },
  });

  const noDish = !options.menuItems.length;
  const submit = () => {
    const newDish = { name: dishName, kind, priceVnd: priceVnd || null };
    const newBranch = { address, areaCode };
    const given = options.ask.flatMap(({ field }) => told[field]?.trim() ? [{ field, text: told[field] }] : []);
    const answers = given.length ? { answers: given } : {};
    const checked = owning
      ? newIdeaInputSchema.safeParse({
        ...(menu === NEW ? { newDish } : { menuItemId: menu }), ...(branch === NEW ? { newBranch } : branch === NONE ? {} : { branchId: branch }), topic: own, keyMessage: own, ...answers,
      })
      : autoIdeaInputSchema.safeParse({ ...(noDish ? { newDish } : {}), ...answers });
    if (!checked.success) {
      const next: Errors = {};
      for (const issue of checked.error.issues) {
        const [first, second] = issue.path;
        const name = first === 'newDish' ? (second === 'name' ? 'dishName' : 'priceVnd') : first === 'newBranch' ? second : first;
        if (typeof name === 'string' && name !== 'topic' && !(name in next)) next[name as keyof Errors] = issue.message;
      }
      if (next.keyMessage) next.keyMessage = 'Viết ít nhất 10 ký tự.';
      setErrors(next);
      return;
    }
    setErrors({});
    create.mutate(checked.data);
  };
  const clear = (name: keyof Errors) => setErrors((current) => ({ ...current, [name]: undefined }));

  return <form className="new-post-form" noValidate onSubmit={(event) => { event.preventDefault(); submit(); }}>
    {!owning && <p className="text-sm">Bạn không cần nghĩ ý. Mình đọc hồ sơ, các bài đã làm và chuyện bạn từng kể, rồi tự chọn nội dung, chọn góc và lên bài cho bạn.</p>}
    {!owning && noDish && <p className="text-sm text-muted">Hồ sơ chưa có gì để làm bài. Bạn cho mình biết bài nói về gì, những lần sau không phải nhập lại.</p>}
    {owning && !noDish && <Field label="Bài nói về" error={errors.menuItemId}>{(props) => <select {...props} className="control" value={menu} onChange={(e) => { setMenu(e.currentTarget.value); clear('menuItemId'); }}>
      {options.menuItems.map((item) => <option key={item.id} value={item.id}>{item.name}{item.priceVnd === null ? '' : ` · ${price.format(item.priceVnd)} đ`}</option>)}
      <option value={NEW}>Thêm mới…</option>
    </select>}</Field>}
    {(owning ? menu === NEW : noDish) && <><Field label="Loại">{(props) => <select {...props} className="control" value={kind} onChange={(e) => setKind(itemKindSchema.parse(e.currentTarget.value))}>
      {itemKinds.map((value) => <option key={value} value={value}>{itemKindLabels[value]}</option>)}
    </select>}</Field>
    <div className={kind === 'topic' ? undefined : 'new-post-pair'}>
      <Field label={`Tên ${itemKindLabels[kind].toLowerCase()}`} error={errors.dishName}>{(props) => <input {...props} className="control" value={dishName} maxLength={120}
        onChange={(e) => { setDishName(e.currentTarget.value); clear('dishName'); }} />}</Field>
      {kind !== 'topic' && <Field label="Giá (nếu có)" error={errors.priceVnd}>{(props) => <MoneyInput {...props} value={priceVnd} onChange={(value) => { setPriceVnd(value); clear('priceVnd'); }} />}</Field>}
    </div></>}
    {owning && !placing && <p className="new-post-place">{options.branches[0] ? `Địa chỉ: ${options.branches[0].address}` : 'Bài không nhắc địa chỉ.'} <Button variant="ghost" onClick={() => setPlacing(true)}>{options.branches.length ? 'Đổi' : 'Thêm địa chỉ'}</Button></p>}
    {owning && placing && <Field label="Địa chỉ trong bài" error={errors.branchId}>{(props) => <select {...props} className="control" value={branch} onChange={(e) => { setBranch(e.currentTarget.value); clear('branchId'); }}>
      {options.branches.map((item) => <option key={item.id} value={item.id}>{item.address}</option>)}
      <option value={NONE}>Không nhắc địa chỉ</option>
      <option value={NEW}>Địa chỉ khác…</option>
    </select>}</Field>}
    {owning && branch === NEW && <div className="new-post-pair">
      <Field label="Địa chỉ" error={errors.address}>{(props) => <input {...props} className="control" value={address} maxLength={500} autoComplete="street-address"
        onChange={(e) => { setAddress(e.currentTarget.value); clear('address'); }} />}</Field>
      <Field label="Khu vực" error={errors.areaCode}>{(props) => <select {...props} className="control" value={areaCode} onChange={(e) => { setAreaCode(e.currentTarget.value); clear('areaCode'); }}>
        <option value="">Chọn khu vực</option>
        {meta.data?.areas.map((area) => <option key={area.id} value={area.id}>{area.label}</option>)}
      </select>}</Field>
    </div>}
    {owning && <Field label="Bạn muốn nhấn mạnh gì?" hint="Một câu là đủ. Không cần ghi giá hay địa chỉ." error={errors.keyMessage}>{(props) => <textarea {...props} className="control" rows={2} value={own} maxLength={200}
      onChange={(e) => { setOwn(e.currentTarget.value); clear('keyMessage'); }} />}</Field>}
    {options.ask.length > 0 && <p className="text-sm text-muted">Hồ sơ còn thiếu {options.ask.length} điều giúp bài sát với bạn hơn. Trả lời một lần, những lần sau không hỏi lại; bỏ trống cũng được.</p>}
    {options.ask.map(({ field, question, hint }) => <Field key={field} label={question} hint={hint ?? undefined}>{(props) => <textarea {...props} className="control" rows={2} value={told[field] ?? ''} maxLength={brandAnswerLimit}
      onChange={(e) => { const { value } = e.currentTarget; setTold((old) => ({ ...old, [field]: value })); }} />}</Field>)}
    <p className="text-sm text-muted">Bài nào cần thêm một điều thật từ bạn, mình sẽ hỏi sau khi bạn duyệt kế hoạch.</p>
    <ErrorText error={create.error} />
    <div className="new-post-actions">
      <Button variant="ghost" disabled={create.isPending} onClick={() => { setOwning(!owning); setErrors({}); create.reset(); }}>{owning ? 'Để đội tự chọn' : 'Mình có ý riêng'}</Button>
      <Button type="submit" variant="primary" pending={create.isPending}>{owning ? 'Gửi cho đội' : 'Lên bài giúp mình'}</Button>
    </div>
  </form>;
}
