import { redirect } from 'next/navigation';
import { LensesManager } from '@/components/inventory/LensesManager';
import { getServerSession, isSuperAdmin } from '@/lib/rbac';
import { listLensesWithFilters } from '@/services/inventory.service';

export const dynamic = 'force-dynamic';

export default async function LensesPage() {
  const session = await getServerSession();
  if (!session) {
    redirect('/login');
  }

  const superAdmin = isSuperAdmin(session.role);
  const { lenses, varieties } = await listLensesWithFilters({
    includeArchived: superAdmin,
  });

  return (
    <LensesManager initialLenses={lenses} initialVarieties={varieties} isSuperAdmin={superAdmin} />
  );
}
