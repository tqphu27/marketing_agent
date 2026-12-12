import { AppShell } from '@/components/shell';

export default function Layout({ children }: { children: React.ReactNode }) {
  return <AppShell area="admin">{children}</AppShell>;
}
