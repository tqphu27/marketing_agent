import { BrandDetail } from '@/features/admin/brands';

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ card?: string }> }) {
  const [{ id }, { card }] = await Promise.all([params, searchParams]);
  return <BrandDetail brandId={id} focusCard={card} />;
}
