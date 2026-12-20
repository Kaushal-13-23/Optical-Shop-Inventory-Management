import { redirect } from 'next/navigation';
import { DashboardClient } from '@/components/dashboard/DashboardClient';
import { getServerSession } from '@/lib/rbac';
import { getDashboardSnapshot, type DashboardSnapshot } from '@/services/dashboard.service';

export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  const session = await getServerSession();
  if (!session) {
    redirect('/login');
  }

  let initialData: DashboardSnapshot | null = null;
  let initialError: string | null = null;

  try {
    const result = await getDashboardSnapshot();
    initialData = result.snapshot;
  } catch (err) {
    initialError =
      err instanceof Error ? err.message : 'Unable to load dashboard data. Please try again.';
  }

  return <DashboardClient initialData={initialData} initialError={initialError} />;
}
