import { EarningDetail } from '@/features/creator/profile';
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <EarningDetail id={id} />;
}
