'use client';

import { useRouter } from 'next/navigation';
import { Load, PageHeader } from '@/components/ui';
import { creatorMarket } from '@/lib/features';
import { useMyBrands } from './brand-switch';
import { BrandSettings } from './settings';
import { BrandSurvey } from './survey';

/** Right after sign-up: the same survey as "Thêm thương hiệu", for the brand made at sign-up. */
export function BrandOnboarding() {
  return creatorMarket ? <BrandSettings onboarding /> : <Survey />;
}

function Survey() {
  const brands = useMyBrands();
  const router = useRouter();
  const brand = brands.data?.data[0];
  return <div className="max-w-lg">
    <PageHeader title={brand ? `Làm quen với ${brand.name}` : 'Làm quen'} description="Vài câu ngắn để đội làm bài đúng với bạn." />
    <Load loading={brands.isLoading} error={brands.error} retry={() => void brands.refetch()}>
      {brands.data && <BrandSurvey brandId={brand?.id} onDone={() => router.replace('/brand')} />}
    </Load>
  </div>;
}
