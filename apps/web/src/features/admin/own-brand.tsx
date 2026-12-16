'use client';

import { myBrandCreateSchema, myBrandListSchema, myBrandSchema, type MyBrand } from '@campaign/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, ErrorText, Field, Load, Modal } from '@/components/ui';
import { Conversation, type TodoLinks } from '@/features/assistant/chat';
import { api } from '@/lib/api';
import { useApi } from '@/lib/use-api';

const path = (brandId: string, card?: string) => `/admin/my-brand?brand=${brandId}${card ? `&card=${card}` : ''}`;

/**
 * "Quán của tôi": staff use a brand they belong to exactly like its owner (chat, cards, credit, new posts),
 * without leaving the admin area. With several brands, a picker in the page header switches between them.
 */
export function OwnBrand({ brandId, focusCard }: { brandId?: string; focusCard?: string }) {
  const list = useApi('/me/brands', myBrandListSchema);
  const router = useRouter();
  const brands = list.data?.data ?? [];
  const current = brands.find((brand) => brand.id === brandId) ?? brands[0];
  return <Load loading={list.isLoading} error={list.error} retry={() => void list.refetch()}>
    {list.data && (current ? <div className="own-brand">
      <div className="own-brand-bar">
        {brands.length > 1
          ? <label className="own-brand-pick"><span className="sr-only">Chọn quán</span>
            <select className="control" value={current.id} onChange={(event) => router.push(path(event.currentTarget.value))}>
              {brands.map((brand) => <option key={brand.id} value={brand.id}>{brand.name}</option>)}
            </select>
          </label>
          : <span />}
        <NewBrand variant="ghost" onCreated={(brand) => router.push(path(brand.id))} />
      </div>
      <Conversation key={current.id} brandId={current.id} focusCard={current.id === brandId ? focusCard : undefined}
        links={{ card: (cardId) => path(current.id, cardId), all: null, staff: false, pages: false } satisfies TodoLinks} />
    </div> : <section className="own-brand-empty">
      <h1>Quán của tôi</h1>
      <p className="text-muted">Bạn chưa có quán nào. Tạo một quán để dùng chat, duyệt kế hoạch và làm bài như một chủ quán.</p>
      <NewBrand variant="primary" onCreated={(brand) => router.push(path(brand.id))} />
    </section>)}
  </Load>;
}

function NewBrand({ variant, onCreated }: { variant: 'primary' | 'ghost'; onCreated: (brand: MyBrand) => void }) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [invalid, setInvalid] = useState<string>();
  const create = useMutation({
    mutationFn: (body: { name: string }) => api('/me/brands', { method: 'POST', body, schema: myBrandSchema }),
    onSuccess: async (brand) => {
      await client.invalidateQueries({ queryKey: ['/me/brands'] });
      setOpen(false);
      setName('');
      onCreated(brand);
    },
  });
  return <Modal open={open} setOpen={setOpen} title="Tạo quán" trigger={<Button variant={variant}><Plus className="size-4" aria-hidden />{variant === 'primary' ? 'Tạo quán' : 'Thêm quán'}</Button>}>
    <form className="grid gap-4" noValidate onSubmit={(event) => {
      event.preventDefault();
      const checked = myBrandCreateSchema.safeParse({ name });
      if (!checked.success) { setInvalid(checked.error.issues[0]?.message); return; }
      create.mutate(checked.data);
    }}>
      <Field label="Tên quán" error={invalid}>{(props) => <input {...props} className="control" value={name} maxLength={120} autoFocus
        onChange={(event) => { setName(event.currentTarget.value); setInvalid(undefined); }} />}</Field>
      <ErrorText error={create.error} />
      <div className="flex justify-end"><Button type="submit" variant="primary" pending={create.isPending}>Tạo quán</Button></div>
    </form>
  </Modal>;
}
