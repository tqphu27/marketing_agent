import { CreatorTaskDetail } from '@/features/creator/tasks';
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CreatorTaskDetail id={id} invitation />;
}
