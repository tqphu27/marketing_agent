import { ProfileScreen } from '@/features/brand/profile-screen';

export default async function Page({ searchParams }: { searchParams: Promise<{ brand?: string }> }) {
  return <ProfileScreen brand={(await searchParams).brand} />;
}
