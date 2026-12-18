'use client';

import { autoIdeaInputSchema, autoIdeaResponseSchema, ideaOptionsSchema, newIdeaInputSchema, newIdeaResponseSchema, type IdeaOptions } from '@campaign/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Button, ErrorText, Field, Load, Modal, MoneyInput } from '@/components/ui';
import { api } from '@/lib/api';
import { useApi, useMeta } from '@/lib/use-api';

const NEW = 'new';
const price = new Intl.NumberFormat('vi-VN');
type Errors = Partial<Record<'menuItemId' | 'dishName' | 'priceVnd' | 'branchId' | 'address' | 'areaCode' | 'keyMessage', string>>;

/** "Làm bài mới" in the chat: the team picks and starts a post by itself, or makes the one the member has in mind. */
export function NewPostButton({ brandId, disabled }: { brandId: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return <Modal open={open} setOpen={setOpen} title="Làm bài mới" description="Mình lập kế hoạch rồi gửi bạn duyệt trong chat. Chưa trừ credit."
    trigger={<Button variant="secondary" className="ai-new-post" disabled={disabled}><Plus className="size-4" aria-hidden />Làm bài mới</Button>}>
    {open && <NewPostForm brandId={brandId} onDone={() => setOpen(false)} />}
  </Modal>;
}

function NewPostForm({ brandId, onDone }: { brandId: string; onDone: () => void }) {
  const options = useApi(`/brands/${brandId}/idea-options`, ideaOptionsSchema);
  return <Load loading={options.isLoading} error={options.error} retry={() => void options.refetch()}>
    {options.data && <Form brandId={brandId} options={options.data} onDone={onDone} />}
  </Load>;
}

function Form({ brandId, options, onDone }: { brandId: string; options: IdeaOptions; onDone: () => void }) {
  const client = useQueryClient();
  const meta = useMeta();
  const [menu, setMenu] = useState(options.menuItems[0]?.id ?? NEW);
  const [dishName, setDishName] = useState('');
  const [priceVnd, setPriceVnd] = useState(0);
  const [branch, setBranch] = useState(options.branches[0]?.id ?? NEW);
  const [address, setAddress] = useState('');
  const [areaCode, setAreaCode] = useState('');
  const [placing, setPlacing] = useState(options.branches.length !== 1);
  // Off: the team reads the profile and past posts and picks everything; only a missing dish or address is asked for.
  const [owning, setOwning] = useState(false);
  const [own, setOwn] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const create = useMutation({
    mutationFn: (body: unknown) => (owning
      ? api(`/brands/${brandId}/ideas`, { method: 'POST', body, schema: newIdeaResponseSchema })
      : api(`/brands/${brandId}/ideas/auto`, { method: 'POST', body, schema: autoIdeaResponseSchema })),
    onSuccess: async () => {
      await Promise.all(['chat', 'todos', 'week', 'idea-options'].map((part) => client.invalidateQueries({ queryKey: [`/brands/${brandId}/${part}`] })));
      onDone();
    },
  });

  const noDish = !options.menuItems.length;
  const noBranch = !options.branches.length;
  const submit = () => {
    const newDish = { name: dishName, priceVnd };
    const newBranch = { address, areaCode };
    const checked = owning
      ? newIdeaInputSchema.safeParse({
        ...(menu === NEW ? { newDish } : { menuItemId: menu }), ...(branch === NEW ? { newBranch } : { branchId: branch }), topic: own, keyMessage: own,
      })
      : autoIdeaInputSchema.safeParse({ ...(noDish ? { newDish } : {}), ...(noBranch ? { newBranch } : {}) });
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
    {!owning && <p className="text-sm">Bạn không cần nghĩ ý. Mình đọc hồ sơ, các bài đã làm và chuyện bạn từng kể, rồi tự chọn món, chọn góc và lên bài cho bạn.</p>}
    {!owning && (noDish || noBranch) && <p className="text-sm text-muted">Mình chỉ cần thêm thông tin dưới đây, những lần sau không phải nhập lại.</p>}
    {owning && !noDish && <Field label="Món" error={errors.menuItemId}>{(props) => <select {...props} className="control" value={menu} onChange={(e) => { setMenu(e.currentTarget.value); clear('menuItemId'); }}>
      {options.menuItems.map((item) => <option key={item.id} value={item.id}>{item.name} · {price.format(item.priceVnd)} đ</option>)}
      <option value={NEW}>Món khác…</option>
    </select>}</Field>}
    {(owning ? menu === NEW : noDish) && <div className="new-post-pair">
      <Field label={options.menuItems.length ? 'Tên món' : 'Món'} error={errors.dishName}>{(props) => <input {...props} className="control" value={dishName} maxLength={120}
        onChange={(e) => { setDishName(e.currentTarget.value); clear('dishName'); }} />}</Field>
      <Field label="Giá" error={errors.priceVnd}>{(props) => <MoneyInput {...props} value={priceVnd} onChange={(value) => { setPriceVnd(value); clear('priceVnd'); }} />}</Field>
    </div>}
    {owning && !placing && <p className="new-post-place">Địa chỉ: {options.branches[0]?.address} <Button variant="ghost" onClick={() => setPlacing(true)}>Đổi</Button></p>}
    {owning && placing && !noBranch && <Field label="Địa chỉ quán" error={errors.branchId}>{(props) => <select {...props} className="control" value={branch} onChange={(e) => { setBranch(e.currentTarget.value); clear('branchId'); }}>
      {options.branches.map((item) => <option key={item.id} value={item.id}>{item.address}</option>)}
      <option value={NEW}>Địa chỉ khác…</option>
    </select>}</Field>}
    {(owning ? branch === NEW : noBranch) && <div className="new-post-pair">
      <Field label={options.branches.length ? 'Địa chỉ' : 'Địa chỉ quán'} error={errors.address}>{(props) => <input {...props} className="control" value={address} maxLength={500} autoComplete="street-address"
        onChange={(e) => { setAddress(e.currentTarget.value); clear('address'); }} />}</Field>
      <Field label="Khu vực" error={errors.areaCode}>{(props) => <select {...props} className="control" value={areaCode} onChange={(e) => { setAreaCode(e.currentTarget.value); clear('areaCode'); }}>
        <option value="">Chọn khu vực</option>
        {meta.data?.areas.map((area) => <option key={area.id} value={area.id}>{area.label}</option>)}
      </select>}</Field>
    </div>}
    {owning && <Field label="Bạn muốn nhấn mạnh gì?" hint="Một câu là đủ. Không cần ghi giá hay địa chỉ." error={errors.keyMessage}>{(props) => <textarea {...props} className="control" rows={2} value={own} maxLength={200}
      onChange={(e) => { setOwn(e.currentTarget.value); clear('keyMessage'); }} />}</Field>}
    <p className="text-sm text-muted">Nếu chưa có chuyện thật nào hợp với bài, mình sẽ hỏi bạn một câu sau khi bạn duyệt kế hoạch.</p>
    <ErrorText error={create.error} />
    <div className="new-post-actions">
      <Button variant="ghost" disabled={create.isPending} onClick={() => { setOwning(!owning); setErrors({}); create.reset(); }}>{owning ? 'Để đội tự chọn' : 'Mình có ý riêng'}</Button>
      <Button type="submit" variant="primary" pending={create.isPending}>{owning ? 'Gửi cho đội' : 'Lên bài giúp mình'}</Button>
    </div>
  </form>;
}
