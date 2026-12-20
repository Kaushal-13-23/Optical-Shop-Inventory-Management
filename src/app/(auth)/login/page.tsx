import { redirect } from 'next/navigation';
import { LoginForm } from '@/components/auth/LoginForm';
import { getServerSession } from '@/lib/rbac';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  const session = await getServerSession();
  if (session) {
    redirect('/');
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-4 py-12">
      <div className="w-full max-w-sm border border-border-erp bg-surface">
        <div className="border-b border-border-erp px-6 py-5">
          <p className="font-mono text-[11px] uppercase tracking-wider text-accent">
            Optical Shop ERP
          </p>
          <h1 className="mt-1 text-lg font-semibold tracking-tight text-ink">
            Inventory &amp; Non-GST POS
          </h1>
          <p className="mt-1 text-xs text-ink/65">
            Sign in with your assigned staff credentials to continue.
          </p>
        </div>
        <div className="p-6">
          <LoginForm />
        </div>
      </div>
    </main>
  );
}
