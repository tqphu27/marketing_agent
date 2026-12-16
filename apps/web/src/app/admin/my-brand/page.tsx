import { OwnBrand } from '@/features/admin/own-brand';

export default async function Page({ searchParams }: { searchParams: Promise<{ brand?: string; card?: string }> }) {
  const { brand, card } = await searchParams;
  return <OwnBrand brandId={brand} focusCard={card} />;
}
