'use client';

import { myBrandListSchema } from '@campaign/shared';
import { useRouter } from 'next/navigation';
import { Load } from '@/components/ui';
import { SidebarThreads } from '@/components/page-actions';
import { ChatThreads, Conversation, type TodoLinks } from '@/features/assistant/chat';
import { NewBrandButton } from '@/features/brand/survey';
import { useApi } from '@/lib/use-api';

const path = (brandId: string, card?: string) => `/admin/my-brand?brand=${brandId}${card ? `&card=${card}` : ''}`;

/**
 * "Thương hiệu của tôi": staff use a brand they belong to exactly like its owner (chat, cards, credit, new posts),
 * without leaving the admin area. Their brands are listed as conversations, as in the owner's chat.
 */
export function OwnBrand({ brandId, focusCard }: { brandId?: string; focusCard?: string }) {
  const list = useApi('/me/brands', myBrandListSchema);
  const router = useRouter();
  const brands = list.data?.data ?? [];
  const current = brands.find((brand) => brand.id === brandId) ?? brands[0];
  return <Load loading={list.isLoading} error={list.error} retry={() => void list.refetch()}>
    {list.data && (current ? <div className="own-brand">
      <SidebarThreads><ChatThreads brands={brands} current={current.id} href={(id) => path(id)}
        action={<NewBrandButton variant="ghost" onCreated={(id) => router.push(path(id))} />} /></SidebarThreads>
      <div className="chat-inbox" data-open={brandId ? '' : undefined}>
        <ChatThreads brands={brands} current={current.id} href={(id) => path(id)}
          action={<NewBrandButton variant="ghost" onCreated={(id) => router.push(path(id))} />} />
        <Conversation key={current.id} brandId={current.id} focusCard={current.id === brandId ? focusCard : undefined}
          onBack={() => router.push('/admin/my-brand')}
          links={{ brand: (id) => path(id), card: (cardId) => path(current.id, cardId), all: null, staff: false, pages: false, profile: `/admin/my-brand/profile?brand=${current.id}`, strategy: `/admin/my-brand/strategy?brand=${current.id}` } satisfies TodoLinks} />
      </div>
    </div> : <section className="own-brand-empty">
      <h1>Thương hiệu của tôi</h1>
      <p className="text-muted">Bạn chưa có thương hiệu nào. Tạo một thương hiệu để dùng chat, duyệt kế hoạch và làm bài như một chủ thương hiệu.</p>
      <NewBrandButton variant="primary" onCreated={(id) => router.push(path(id))} />
    </section>)}
  </Load>;
}
