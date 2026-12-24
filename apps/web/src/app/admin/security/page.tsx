'use client';

import { SecurityScreen } from '@/features/totp';
import { useSession } from '@/lib/use-api';

export default function Page() {
  const session = useSession();
  return <SecurityScreen user={session.data?.user} />;
}
