'use client';

import { Load, PageHeader } from '@/components/ui';
import { ProfilePage } from '@/features/assistant/profile';
import { useSession } from '@/lib/use-api';
import { AutoPlanSettings } from './auto-approve';
import { BrandFilterMenu, useBrandScope } from './brand-switch';
import { NewBrandButton } from './survey';

/** "Hồ sơ thương hiệu": the whole profile of one brand on a page of its own, for owners and for staff with their own brands. */
export function ProfileScreen({ brand }: { brand?: string }) {
  const scope = useBrandScope(brand);
  const session = useSession();
  const current = scope.selected ?? scope.brands[0];
  const role = session.data?.user.role;
  return <>
    <PageHeader title="Hồ sơ thương hiệu" description="Đội làm bài dựa trên những thông tin này. Bài đã viết vẫn giữ thông tin lúc viết."
      action={<div className="profile-page-tools">
        <BrandFilterMenu brands={scope.brands} value={current?.id ?? null} onChange={scope.setBrand} allowAll={false} />
        {role && role !== 'brand_member' && <NewBrandButton variant="secondary" onCreated={scope.setBrand} />}
      </div>} />
    <Load loading={scope.list.isLoading} error={scope.list.error} retry={() => void scope.list.refetch()}>
      {current ? <>
        <ProfilePage key={current.id} brandId={current.id} />
        {/* Staff with their own brands have no "Cài đặt" screen, so the switches sit here for them. */}
        {(role === 'ops' || role === 'admin') && <AutoPlanSettings key={`approve-${current.id}`} brandId={current.id} />}
      </> : <p className="text-muted">Bạn chưa có thương hiệu nào.</p>}
    </Load>
  </>;
}
