import { AuthScreen } from '@/features/auth';
export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return <AuthScreen next={next} />;
}
