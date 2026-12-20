import { UsersManager } from '@/components/users/UsersManager';
import { getServerSession, isSuperAdmin } from '@/lib/rbac';
import { listAllSafeUsers } from '@/services/users.service';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function UsersPage() {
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
          Your account does not have permission to view or manage user accounts.
        </p>
      </section>
    );
  }

  const users = await listAllSafeUsers();
  return <UsersManager initialUsers={users} currentUserId={session.user_id} />;
}
