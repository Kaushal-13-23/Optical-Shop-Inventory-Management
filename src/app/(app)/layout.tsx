import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { AppShell } from '@/components/layout/AppShell';
import { getServerSession } from '@/lib/rbac';

export const dynamic = 'force-dynamic';

export default async function AuthenticatedAppLayout({ children }: { children: ReactNode }) {
  const session = await getServerSession();
  if (!session) {
    redirect('/login');
  }

  return (
    <AppShell username={session.username} role={session.role}>
      {children}
    </AppShell>
  );
}
