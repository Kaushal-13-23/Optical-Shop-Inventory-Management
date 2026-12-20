'use client';

import { useState, type FormEvent } from 'react';
import { KeyRound, Plus, UserCheck, UserX, X } from 'lucide-react';
import type { SafeUser } from '@/types/domain';

interface UsersManagerProps {
  initialUsers: SafeUser[];
  currentUserId: string;
}

export function UsersManager({ initialUsers, currentUserId }: UsersManagerProps) {
  const [users, setUsers] = useState<SafeUser[]>(initialUsers);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [createSubmitting, setCreateSubmitting] = useState(false);

  const [resetTarget, setResetTarget] = useState<SafeUser | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetSubmitting, setResetSubmitting] = useState(false);

  const [togglingId, setTogglingId] = useState<string | null>(null);

  function extractErrorMessage(body: {
    error?: { message?: string; details?: { fields?: Record<string, string> } };
  }): string {
    const fieldMsg = body.error?.details?.fields
      ? Object.values(body.error.details.fields)[0]
      : undefined;
    return fieldMsg ?? body.error?.message ?? 'Request failed.';
  }

  async function handleCreateAdmin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreateError(null);
    setNotice(null);
    setCreateSubmitting(true);

    try {
      const res = await fetch('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: newUsername.trim().toLowerCase(),
          password: newPassword,
        }),
      });
      const body = (await res.json()) as {
        user?: SafeUser;
        error?: { message?: string; details?: { fields?: Record<string, string> } };
      };

      if (!res.ok || !body.user) {
        setCreateError(extractErrorMessage(body));
        return;
      }

      setUsers((prev) => [...prev, body.user!]);
      setNewUsername('');
      setNewPassword('');
      setCreateOpen(false);
      setNotice(`Created Admin account "${body.user.username}".`);
    } catch {
      setCreateError('Unable to reach server. Please try again.');
    } finally {
      setCreateSubmitting(false);
    }
  }

  async function handleToggleStatus(user: SafeUser) {
    setError(null);
    setNotice(null);
    const nextStatus = user.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE';
    setTogglingId(user.user_id);

    try {
      const res = await fetch('/api/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: user.user_id,
          status: nextStatus,
        }),
      });
      const body = (await res.json()) as {
        user?: SafeUser;
        error?: { message?: string; details?: { fields?: Record<string, string> } };
      };

      if (!res.ok || !body.user) {
        setError(extractErrorMessage(body));
        return;
      }

      setUsers((prev) => prev.map((u) => (u.user_id === user.user_id ? body.user! : u)));
      setNotice(`Set "${body.user.username}" to ${body.user.status}.`);
    } catch {
      setError('Unable to reach server. Please try again.');
    } finally {
      setTogglingId(null);
    }
  }

  async function handleResetPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!resetTarget) return;
    setResetError(null);
    setNotice(null);
    setResetSubmitting(true);

    try {
      const res = await fetch('/api/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: resetTarget.user_id,
          new_password: resetPassword,
        }),
      });
      const body = (await res.json()) as {
        user?: SafeUser;
        error?: { message?: string; details?: { fields?: Record<string, string> } };
      };

      if (!res.ok) {
        setResetError(extractErrorMessage(body));
        return;
      }

      setNotice(`Password reset for "${resetTarget.username}".`);
      setResetTarget(null);
      setResetPassword('');
    } catch {
      setResetError('Unable to reach server. Please try again.');
    } finally {
      setResetSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">User Administration</h1>
          <p className="text-xs text-ink/70">
            Create Admin staff accounts, enable or disable access, and reset passwords.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setCreateError(null);
            setCreateOpen(true);
          }}
          className="inline-flex items-center gap-1.5 border border-ink bg-ink px-3 py-2 text-xs font-medium text-surface hover:bg-ink/90"
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
          <span>Add Admin Account</span>
        </button>
      </div>

      {error ? (
        <div
          role="alert"
          className="border border-status-out/40 bg-status-out/5 px-3 py-2 text-xs font-medium text-status-out"
        >
          {error}
        </div>
      ) : null}

      {notice ? (
        <div className="border border-status-in/40 bg-status-in/5 px-3 py-2 text-xs font-medium text-status-in">
          {notice}
        </div>
      ) : null}

      <div className="overflow-x-auto border border-border-erp bg-surface">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-border-erp bg-canvas text-xs font-medium uppercase tracking-wide text-ink/70">
              <th className="px-4 py-2.5">User ID</th>
              <th className="px-4 py-2.5">Username</th>
              <th className="px-4 py-2.5">Role</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => {
              const isCurrent = user.user_id === currentUserId;
              const isActive = user.status === 'ACTIVE';
              return (
                <tr key={user.user_id} className="border-b border-border-erp last:border-b-0">
                  <td className="px-4 py-2.5 font-mono text-xs tabular-nums text-ink">
                    {user.user_id}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-ink">
                    {user.username}
                    {isCurrent ? (
                      <span className="ml-2 font-sans text-[11px] text-ink/55">(you)</span>
                    ) : null}
                  </td>
                  <td className="px-4 py-2.5 text-xs font-medium text-ink/85">
                    {user.role === 'SUPER_ADMIN' ? 'Super Admin' : 'Admin'}
                  </td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`inline-block border px-2 py-0.5 text-[11px] font-medium ${
                        isActive
                          ? 'border-status-in/40 bg-status-in/5 text-status-in'
                          : 'border-status-out/40 bg-status-out/5 text-status-out'
                      }`}
                    >
                      {isActive ? 'ACTIVE' : 'DISABLED'}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setResetError(null);
                          setResetPassword('');
                          setResetTarget(user);
                        }}
                        className="inline-flex items-center gap-1 border border-border-erp bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-canvas"
                      >
                        <KeyRound className="h-3.5 w-3.5" strokeWidth={1.5} />
                        <span>Reset Password</span>
                      </button>
                      <button
                        type="button"
                        disabled={togglingId === user.user_id}
                        onClick={() => handleToggleStatus(user)}
                        className="inline-flex items-center gap-1 border border-border-erp bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-canvas disabled:opacity-50"
                      >
                        {isActive ? (
                          <>
                            <UserX className="h-3.5 w-3.5 text-status-out" strokeWidth={1.5} />
                            <span>Disable</span>
                          </>
                        ) : (
                          <>
                            <UserCheck className="h-3.5 w-3.5 text-status-in" strokeWidth={1.5} />
                            <span>Enable</span>
                          </>
                        )}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Create Admin modal */}
      {createOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-admin-title"
        >
          <div className="w-full max-w-md border border-border-erp bg-surface">
            <div className="flex items-center justify-between border-b border-border-erp px-5 py-3">
              <h2 id="create-admin-title" className="text-sm font-semibold text-ink">
                Add Admin Account
              </h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                aria-label="Close modal"
                className="p-1 text-ink/60 hover:text-ink"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>
            <form onSubmit={handleCreateAdmin} className="space-y-4 p-5" noValidate>
              <div>
                <label htmlFor="new_admin_username" className="mb-1 block text-xs font-medium">
                  Username (3-32 chars, lowercase letters/digits/._-)
                </label>
                <input
                  id="new_admin_username"
                  type="text"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  className="w-full border border-border-erp bg-surface px-3 py-2 font-mono text-sm focus:border-accent focus:outline-none"
                  placeholder="staff_counter_2"
                />
              </div>
              <div>
                <label htmlFor="new_admin_password" className="mb-1 block text-xs font-medium">
                  Initial Password (min 10 characters)
                </label>
                <input
                  id="new_admin_password"
                  type="password"
                  autoComplete="new-password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full border border-border-erp bg-surface px-3 py-2 text-sm focus:border-accent focus:outline-none"
                />
              </div>
              {createError ? (
                <p
                  role="alert"
                  className="border border-status-out/40 bg-status-out/5 px-3 py-2 text-xs text-status-out"
                >
                  {createError}
                </p>
              ) : null}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="border border-border-erp bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-canvas"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createSubmitting}
                  className="border border-ink bg-ink px-3 py-1.5 text-xs font-medium text-surface hover:bg-ink/90 disabled:opacity-60"
                >
                  {createSubmitting ? 'Creating...' : 'Create Admin'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Reset Password modal */}
      {resetTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-password-title"
        >
          <div className="w-full max-w-md border border-border-erp bg-surface">
            <div className="flex items-center justify-between border-b border-border-erp px-5 py-3">
              <h2 id="reset-password-title" className="text-sm font-semibold text-ink">
                Reset Password: {resetTarget.username}
              </h2>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                aria-label="Close modal"
                className="p-1 text-ink/60 hover:text-ink"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>
            <form onSubmit={handleResetPassword} className="space-y-4 p-5" noValidate>
              <div>
                <label htmlFor="reset_password_input" className="mb-1 block text-xs font-medium">
                  New Password (min 10 characters)
                </label>
                <input
                  id="reset_password_input"
                  type="password"
                  autoComplete="new-password"
                  required
                  value={resetPassword}
                  onChange={(e) => setResetPassword(e.target.value)}
                  className="w-full border border-border-erp bg-surface px-3 py-2 text-sm focus:border-accent focus:outline-none"
                />
              </div>
              {resetError ? (
                <p
                  role="alert"
                  className="border border-status-out/40 bg-status-out/5 px-3 py-2 text-xs text-status-out"
                >
                  {resetError}
                </p>
              ) : null}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="border border-border-erp bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-canvas"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={resetSubmitting}
                  className="border border-ink bg-ink px-3 py-1.5 text-xs font-medium text-surface hover:bg-ink/90 disabled:opacity-60"
                >
                  {resetSubmitting ? 'Saving...' : 'Reset Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
