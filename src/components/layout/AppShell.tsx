'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  FileText,
  Glasses,
  KeyRound,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Receipt,
  Tags,
  Users,
  X,
} from 'lucide-react';
import { ChangePasswordModal } from '@/components/layout/ChangePasswordModal';
import type { UserRole } from '@/types/domain';

interface AppShellProps {
  username: string;
  role: UserRole;
  children: ReactNode;
}

interface NavItem {
  href: string;
  label: string;
  icon: 'dashboard' | 'billing' | 'lenses' | 'frames' | 'frameTypes' | 'invoices' | 'users';
  superAdminOnly?: boolean;
}

const NAV_ITEMS: readonly NavItem[] = [
  { href: '/', label: 'Dashboard', icon: 'dashboard' },
  { href: '/billing', label: 'New Bill', icon: 'billing' },
  { href: '/lenses', label: 'Lenses', icon: 'lenses' },
  { href: '/frames', label: 'Frames', icon: 'frames' },
  { href: '/frame-types', label: 'Frame Types', icon: 'frameTypes', superAdminOnly: true },
  { href: '/invoices', label: 'Invoice History', icon: 'invoices' },
  { href: '/users', label: 'Users', icon: 'users', superAdminOnly: true },
];

function renderNavIcon(icon: NavItem['icon']) {
  const cls = 'h-4 w-4 shrink-0';
  switch (icon) {
    case 'dashboard':
      return <LayoutDashboard className={cls} strokeWidth={1.5} />;
    case 'billing':
      return <Receipt className={cls} strokeWidth={1.5} />;
    case 'lenses':
      return <Layers className={cls} strokeWidth={1.5} />;
    case 'frames':
      return <Glasses className={cls} strokeWidth={1.5} />;
    case 'frameTypes':
      return <Tags className={cls} strokeWidth={1.5} />;
    case 'invoices':
      return <FileText className={cls} strokeWidth={1.5} />;
    case 'users':
      return <Users className={cls} strokeWidth={1.5} />;
  }
}

export function AppShell({ username, role, children }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const visibleItems = NAV_ITEMS.filter((item) => !item.superAdminOnly || role === 'SUPER_ADMIN');
  const roleLabel = role === 'SUPER_ADMIN' ? 'Super Admin' : 'Admin';

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } finally {
      router.replace('/login');
      router.refresh();
    }
  }

  function renderNavLinks() {
    return (
      <nav aria-label="Main navigation" className="flex flex-col gap-0.5 p-3">
        {visibleItems.map((item) => {
          const active =
            item.href === '/'
              ? pathname === '/'
              : pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setDrawerOpen(false)}
              className={`flex items-center gap-2.5 border-l-2 px-3 py-2 text-sm font-medium transition-colors ${
                active
                  ? 'border-accent bg-accent/5 text-accent'
                  : 'border-transparent text-ink/75 hover:bg-canvas hover:text-ink'
              }`}
            >
              {renderNavIcon(item.icon)}
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    );
  }

  return (
    <div className="min-h-screen bg-canvas text-ink">
      {/* Desktop fixed 240px left sidebar (SRS Section 5.1) */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[240px] flex-col border-r border-border-erp bg-surface lg:flex">
        <div className="flex h-14 items-center border-b border-border-erp px-4">
          <Link href="/" className="flex flex-col leading-tight">
            <span className="text-sm font-semibold tracking-tight text-ink">Optical POS</span>
            <span className="font-mono text-[11px] text-ink/55">Inventory &amp; Billing</span>
          </Link>
        </div>
        <div className="flex-1 overflow-y-auto">{renderNavLinks()}</div>
        <div className="border-t border-border-erp px-4 py-3 font-mono text-[11px] text-ink/55">
          Non-GST Retail ERP
        </div>
      </aside>

      {/* Tablet / mobile collapsible drawer */}
      {drawerOpen ? (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-ink/40"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex w-[240px] flex-col border-r border-border-erp bg-surface">
            <div className="flex h-14 items-center justify-between border-b border-border-erp px-4">
              <span className="text-sm font-semibold text-ink">Optical POS</span>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close navigation menu"
                className="p-1 text-ink/70 hover:text-ink"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">{renderNavLinks()}</div>
          </aside>
        </div>
      ) : null}

      <div className="flex min-h-screen flex-col lg:pl-[240px]">
        {/* Top status bar */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-border-erp bg-surface px-4 lg:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              className="border border-border-erp p-1.5 text-ink/80 hover:bg-canvas lg:hidden"
            >
              <Menu className="h-4 w-4" strokeWidth={1.5} />
            </button>
            <div className="flex items-center gap-2 text-xs">
              <span className="font-mono font-medium text-ink">{username}</span>
              <span className="border border-border-erp bg-canvas px-2 py-0.5 font-medium text-ink/80">
                {roleLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/billing"
              className="border border-accent bg-accent px-3 py-1.5 text-xs font-medium text-surface hover:bg-accent/90"
            >
              New Bill
            </Link>
            <button
              type="button"
              onClick={() => setPasswordModalOpen(true)}
              className="inline-flex items-center gap-1.5 border border-border-erp bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-canvas"
              title="Change Password"
            >
              <KeyRound className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span className="hidden sm:inline">Password</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              className="inline-flex items-center gap-1.5 border border-border-erp bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-canvas disabled:opacity-60"
            >
              <LogOut className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span className="hidden sm:inline">{loggingOut ? 'Signing out...' : 'Sign Out'}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6">{children}</main>
      </div>

      <ChangePasswordModal open={passwordModalOpen} onClose={() => setPasswordModalOpen(false)} />
    </div>
  );
}
