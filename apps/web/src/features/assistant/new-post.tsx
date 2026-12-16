'use client';

import { ideaOptionsSchema, newIdeaInputSchema, newIdeaResponseSchema, type IdeaOptions } from '@campaign/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Button, ErrorText, Field, Load, Modal, MoneyInput } from '@/components/ui';
import { api } from '@/lib/api';
import { useApi, useMeta } from '@/lib/use-api';

const NEW = 'new';
const price = new Intl.NumberFormat('vi-VN');
type Errors = Partial<Record<'menuItemId' | 'dishName' | 'priceVnd' | 'branchId' | 'address' | 'areaCode' | 'topic' | 'keyMessage' | 'story', string>>;

/** "Làm bài mới" in the chat: any member of the brand asks the team for one storytelling video. */
export function NewPostButton({ brandId, disabled }: { brandId: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return <Modal open={open} setOpen={setOpen} title="Làm bài mới" description="Một video kể chuyện về một món của quán. Mình lập kế hoạch rồi gửi bạn duyệt trong chat."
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
  const [topic, setTopic] = useState('');
  const [keyMessage, setKeyMessage] = useState('');
  const [story, setStory] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const create = useMutation({
    mutationFn: (body: unknown) => api(`/brands/${brandId}/ideas`, { method: 'POST', body, schema: newIdeaResponseSchema }),
    onSuccess: async () => {
      await Promise.all(['chat', 'todos', 'week', 'idea-options'].map((part) => client.invalidateQueries({ queryKey: [`/brands/${brandId}/${part}`] })));
      onDone();
    },
  });

  const submit = () => {
    const body = {
      ...(menu === NEW ? { newDish: { name: dishName, priceVnd } } : { menuItemId: menu }),
      ...(branch === NEW ? { newBranch: { address, areaCode } } : { branchId: branch }),
      topic, keyMessage, story,
    };
    const checked = newIdeaInputSchema.safeParse(body);
    if (!checked.success) {
      const next: Errors = {};
      for (const issue of checked.error.issues) {
        const [first, second] = issue.path;
        const name = first === 'newDish' ? (second === 'name' ? 'dishName' : 'priceVnd') : first === 'newBranch' ? second : first;
        if (typeof name === 'string' && !(name in next)) next[name as keyof Errors] = issue.message;
      }
      setErrors(next);
      return;
    }
    setErrors({});
    create.mutate(checked.data);
  };
  const clear = (name: keyof Errors) => setErrors((current) => ({ ...current, [name]: undefined }));

  return <form className="new-post-form" noValidate onSubmit={(event) => { event.preventDefault(); submit(); }}>
    {options.menuItems.length > 0 && <Field label="Món" error={errors.menuItemId}>{(props) => <select {...props} className="control" value={menu} onChange={(e) => { setMenu(e.currentTarget.value); clear('menuItemId'); }}>
      {options.menuItems.map((item) => <option key={item.id} value={item.id}>{item.name} · {price.format(item.priceVnd)} đ</option>)}
      <option value={NEW}>Món khác…</option>
    </select>}</Field>}
    {menu === NEW && <div className="new-post-pair">
      <Field label={options.menuItems.length ? 'Tên món' : 'Món'} error={errors.dishName}>{(props) => <input {...props} className="control" value={dishName} maxLength={120}
        onChange={(e) => { setDishName(e.currentTarget.value); clear('dishName'); }} />}</Field>
      <Field label="Giá" error={errors.priceVnd}>{(props) => <MoneyInput {...props} value={priceVnd} onChange={(value) => { setPriceVnd(value); clear('priceVnd'); }} />}</Field>
    </div>}
    {options.branches.length > 0 && <Field label="Địa chỉ quán" error={errors.branchId}>{(props) => <select {...props} className="control" value={branch} onChange={(e) => { setBranch(e.currentTarget.value); clear('branchId'); }}>
      {options.branches.map((item) => <option key={item.id} value={item.id}>{item.address}</option>)}
      <option value={NEW}>Địa chỉ khác…</option>
    </select>}</Field>}
    {branch === NEW && <div className="new-post-pair">
      <Field label={options.branches.length ? 'Địa chỉ' : 'Địa chỉ quán'} error={errors.address}>{(props) => <input {...props} className="control" value={address} maxLength={500} autoComplete="street-address"
        onChange={(e) => { setAddress(e.currentTarget.value); clear('address'); }} />}</Field>
      <Field label="Khu vực" error={errors.areaCode}>{(props) => <select {...props} className="control" value={areaCode} onChange={(e) => { setAreaCode(e.currentTarget.value); clear('areaCode'); }}>
        <option value="">Chọn khu vực</option>
        {meta.data?.areas.map((area) => <option key={area.id} value={area.id}>{area.label}</option>)}
      </select>}</Field>
    </div>}
    <Field label="Chủ đề" hint="Ví dụ: Vì sao quán tráng bánh theo mẻ nhỏ?" error={errors.topic}>{(props) => <input {...props} className="control" value={topic} maxLength={200}
      onChange={(e) => { setTopic(e.currentTarget.value); clear('topic'); }} />}</Field>
    <Field label="Thông điệp chính" hint="Một câu khách cần nhớ sau khi xem." error={errors.keyMessage}>{(props) => <input {...props} className="control" value={keyMessage} maxLength={300}
      onChange={(e) => { setKeyMessage(e.currentTarget.value); clear('keyMessage'); }} />}</Field>
    <Field label="Câu chuyện (không bắt buộc)" hint="Một chuyện thật của quán. Để trống thì mình sẽ hỏi bạn sau khi duyệt kế hoạch." error={errors.story}>
      {(props) => <textarea {...props} className="control" rows={4} value={story} maxLength={2000} onChange={(e) => { setStory(e.currentTarget.value); clear('story'); }} />}
    </Field>
    <ErrorText error={create.error} />
    <div className="new-post-actions"><Button type="submit" variant="primary" pending={create.isPending}>Gửi cho đội</Button></div>
  </form>;
}
