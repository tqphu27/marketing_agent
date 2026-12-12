import { AuthScreen } from '@/features/auth';
export default async function Page({ searchParams }: { searchParams: Promise<{ role?: string }> }) {
  const { role } = await searchParams;
  return <AuthScreen signup initialRole={role === 'creator' ? 'creator' : 'brand_owner'} />;
}
