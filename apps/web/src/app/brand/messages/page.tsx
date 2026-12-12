import { ChatPage } from '@/features/chat/chat';
export default async function Page({ searchParams }: { searchParams: Promise<{ task?: string }> }) {
  const { task } = await searchParams;
  return <ChatPage initialTask={task} />;
}
