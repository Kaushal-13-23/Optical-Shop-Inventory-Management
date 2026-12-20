'use client';

import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';

interface ChangePasswordModalProps {
  open: boolean;
  onClose: () => void;
}

export function ChangePasswordModal({ open, onClose }: ChangePasswordModalProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!open) {
    return null;
  }

  function resetAndClose() {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setError(null);
    setSuccess(null);
    onClose();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSuccess(null);

    if (newPassword.length < 10) {
      setError('New password must be at least 10 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
        }),
      });

      const body = (await res.json()) as {
        error?: { message?: string; details?: { fields?: Record<string, string> } };
      };

      if (!res.ok) {
        const fieldMsg = body.error?.details?.fields
          ? Object.values(body.error.details.fields)[0]
          : undefined;
        setError(fieldMsg ?? body.error?.message ?? 'Unable to update password.');
        return;
      }

      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setSuccess('Password updated successfully.');
    } catch {
      setError('Unable to reach server. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="change-password-title"
    >
      <div className="w-full max-w-md border border-border-erp bg-surface">
        <div className="flex items-center justify-between border-b border-border-erp px-5 py-3">
          <h2 id="change-password-title" className="text-sm font-semibold text-ink">
            Change Password
          </h2>
          <button
            type="button"
            onClick={resetAndClose}
            aria-label="Close modal"
            className="p-1 text-ink/60 hover:text-ink"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5" noValidate>
          <div>
            <label htmlFor="current_password" className="mb-1 block text-xs font-medium text-ink">
              Current Password
            </label>
            <input
              id="current_password"
              type="password"
              autoComplete="current-password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full border border-border-erp bg-surface px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="new_password" className="mb-1 block text-xs font-medium text-ink">
              New Password (min 10 characters)
            </label>
            <input
              id="new_password"
              type="password"
              autoComplete="new-password"
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full border border-border-erp bg-surface px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="confirm_password" className="mb-1 block text-xs font-medium text-ink">
              Confirm New Password
            </label>
            <input
              id="confirm_password"
              type="password"
              autoComplete="new-password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full border border-border-erp bg-surface px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
            />
          </div>

          {error ? (
            <p
              role="alert"
              className="border border-status-out/40 bg-status-out/5 px-3 py-2 text-xs text-status-out"
            >
              {error}
            </p>
          ) : null}

          {success ? (
            <p className="border border-status-in/40 bg-status-in/5 px-3 py-2 text-xs text-status-in">
              {success}
            </p>
          ) : null}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={resetAndClose}
              className="border border-border-erp bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-canvas"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="border border-ink bg-ink px-3 py-1.5 text-xs font-medium text-surface hover:bg-ink/90 disabled:opacity-60"
            >
              {submitting ? 'Updating...' : 'Update Password'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
