import { redirect } from 'next/navigation';
import { FramesManager } from '@/components/inventory/FramesManager';
import { getServerSession, isSuperAdmin } from '@/lib/rbac';
import { listFramesWithFilters } from '@/services/inventory.service';

export const dynamic = 'force-dynamic';

export default async function FramesPage() {
  const session = await getServerSession();
  if (!session) {
    redirect('/login');
  }

  const superAdmin = isSuperAdmin(session.role);
  const { frames, frameTypes } = await listFramesWithFilters({
    includeArchived: superAdmin,
  });

  return <FramesManager initialFrames={frames} frameTypes={frameTypes} isSuperAdmin={superAdmin} />;
}
