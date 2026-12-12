import { CreatorJobs } from '@/features/creator/tasks';

export default function Page() {
  return <>
    <link rel="preload" href="/api/v1/creator/invitations" as="fetch" crossOrigin="anonymous" />
    <CreatorJobs />
  </>;
}
