import { redirect } from 'next/navigation';
import { OpsQueue } from '@/features/admin/operations';
import { creatorMarket } from '@/lib/features';

export default function Page() {
  if (!creatorMarket) redirect('/admin/brands');
  return <OpsQueue />;
}
