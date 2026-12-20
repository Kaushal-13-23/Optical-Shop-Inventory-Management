import { redirect } from 'next/navigation';
import { FrameTypesManager } from '@/components/inventory/FrameTypesManager';
import { getServerSession, isSuperAdmin } from '@/lib/rbac';
import { listFrameTypesWithCounts } from '@/services/inventory.service';

export const dynamic = 'force-dynamic';

export default async function FrameTypesPage() {
  const session = await getServerSession();
  if (!session) {
    redirect('/login');
  }

  if (!isSuperAdmin(session.role)) {
    return (
      <section className="max-w-xl border border-status-out/40 bg-surface p-6">
        <p className="font-mono text-xs uppercase tracking-wider text-status-out">403 Forbidden</p>
        <h1 className="mt-1.5 text-lg font-semibold text-ink">Super Admin Access Required</h1>
        <p className="mt-2 text-sm text-ink/75">
          Your account does not have permission to manage frame types.
        </p>
      </section>
    );
  }

  const frameTypes = await listFrameTypesWithCounts();
  return <FrameTypesManager initialFrameTypes={frameTypes} />;
}
