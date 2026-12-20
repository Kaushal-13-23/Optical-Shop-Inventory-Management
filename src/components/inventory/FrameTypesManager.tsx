'use client';

import { useState, type FormEvent } from 'react';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { formatIstDisplay } from '@/lib/dates';
import type { FrameTypeWithCount } from '@/services/inventory.service';

interface FrameTypesManagerProps {
  initialFrameTypes: FrameTypeWithCount[];
}

export function FrameTypesManager({ initialFrameTypes }: FrameTypesManagerProps) {
  const [frameTypes, setFrameTypes] = useState<FrameTypeWithCount[]>(initialFrameTypes);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function extractError(body: {
    error?: { message?: string; details?: { fields?: Record<string, string> } };
  }): string {
    const fieldMsg = body.error?.details?.fields
      ? Object.values(body.error.details.fields)[0]
      : undefined;
    return fieldMsg ?? body.error?.message ?? 'Request failed.';
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    const trimmed = newName.trim();
    if (!trimmed) {
      setError('Enter a frame type name.');
      return;
    }

    setCreating(true);
    try {
      const res = await fetch('/api/frame-types', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type_name: trimmed }),
      });
      const body = (await res.json()) as {
        frameType?: FrameTypeWithCount;
        error?: { message?: string; details?: { fields?: Record<string, string> } };
      };
      if (!res.ok || !body.frameType) {
        setError(extractError(body));
        return;
      }
      setFrameTypes((prev) =>
        [...prev, body.frameType!].sort((a, b) => a.type_id.localeCompare(b.type_id)),
      );
      setNewName('');
      setNotice(`Created frame type "${body.frameType.type_name}".`);
    } catch {
      setError('Unable to reach server. Please try again.');
    } finally {
      setCreating(false);
    }
  }

  async function handleRename(id: string) {
    setError(null);
    setNotice(null);
    const trimmed = editingName.trim();
    if (!trimmed) {
      setError('Frame type name cannot be empty.');
      return;
    }
    setSavingId(id);
    try {
      const res = await fetch(`/api/frame-types/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type_name: trimmed }),
      });
      const body = (await res.json()) as {
        frameType?: FrameTypeWithCount;
        error?: { message?: string; details?: { fields?: Record<string, string> } };
      };
      if (!res.ok || !body.frameType) {
        setError(extractError(body));
        return;
      }
      setFrameTypes((prev) => prev.map((t) => (t.type_id === id ? body.frameType! : t)));
      setEditingId(null);
      setNotice(`Renamed frame type to "${body.frameType.type_name}".`);
    } catch {
      setError('Unable to reach server. Please try again.');
    } finally {
      setSavingId(null);
    }
  }

  async function handleDelete(ft: FrameTypeWithCount) {
    setError(null);
    setNotice(null);
    setSavingId(ft.type_id);
    try {
      const res = await fetch(`/api/frame-types/${encodeURIComponent(ft.type_id)}`, {
        method: 'DELETE',
      });
      const body = (await res.json()) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(extractError(body));
        return;
      }
      setFrameTypes((prev) => prev.filter((t) => t.type_id !== ft.type_id));
      setNotice(`Deleted frame type "${ft.type_name}".`);
    } catch {
      setError('Unable to reach server. Please try again.');
    } finally {
      setSavingId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-ink">Frame Types</h1>
        <p className="text-xs text-ink/70">
          Super Admin category management. Frame types referenced by any frame SKU (including
          archived) cannot be deleted.
        </p>
      </div>

      <form
        onSubmit={handleCreate}
        className="flex flex-wrap items-center gap-2 border border-border-erp bg-surface p-3"
        noValidate
      >
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="New frame type (e.g. Full-Rim Acetate)"
          className="min-w-[240px] flex-1 border border-border-erp bg-surface px-3 py-1.5 text-sm text-ink focus:border-accent focus:outline-none"
        />
        <button
          type="submit"
          disabled={creating}
          className="inline-flex items-center gap-1.5 border border-ink bg-ink px-3 py-1.5 text-xs font-medium text-surface hover:bg-ink/90 disabled:opacity-60"
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
          <span>{creating ? 'Adding...' : 'Add Frame Type'}</span>
        </button>
      </form>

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
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-border-erp bg-canvas font-medium uppercase tracking-wide text-ink/70">
              <th className="px-3 py-2.5">Type ID</th>
              <th className="px-3 py-2.5">Type Name</th>
              <th className="px-3 py-2.5 text-right">Linked Frames</th>
              <th className="px-3 py-2.5">Created By</th>
              <th className="px-3 py-2.5">Created At (IST)</th>
              <th className="px-3 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {frameTypes.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-xs text-ink/60">
                  No frame types created yet.
                </td>
              </tr>
            ) : (
              frameTypes.map((ft) => (
                <tr key={ft.type_id} className="border-b border-border-erp last:border-b-0">
                  <td className="px-3 py-2 font-mono tabular-nums text-ink">{ft.type_id}</td>
                  <td className="px-3 py-2 text-ink">
                    {editingId === ft.type_id ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={editingName}
                          onChange={(e) => setEditingName(e.target.value)}
                          className="border border-border-erp bg-surface px-2 py-1 text-xs focus:border-accent focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={savingId === ft.type_id}
                          onClick={() => handleRename(ft.type_id)}
                          aria-label="Save name"
                          className="border border-border-erp p-1 text-status-in hover:bg-canvas"
                        >
                          <Check className="h-3.5 w-3.5" strokeWidth={1.5} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          aria-label="Cancel rename"
                          className="border border-border-erp p-1 text-ink/60 hover:bg-canvas"
                        >
                          <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                        </button>
                      </div>
                    ) : (
                      ft.type_name
                    )}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums text-ink">
                    {ft.frame_count}
                  </td>
                  <td className="px-3 py-2 font-mono text-ink/80">{ft.created_by}</td>
                  <td className="px-3 py-2 font-mono tabular-nums text-ink/70">
                    {formatIstDisplay(ft.created_at)}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(ft.type_id);
                          setEditingName(ft.type_name);
                        }}
                        className="inline-flex items-center gap-1 border border-border-erp bg-surface px-2 py-1 text-[11px] font-medium text-ink hover:bg-canvas"
                      >
                        <Pencil className="h-3 w-3" strokeWidth={1.5} />
                        <span>Rename</span>
                      </button>
                      <button
                        type="button"
                        disabled={ft.frame_count > 0 || savingId === ft.type_id}
                        title={
                          ft.frame_count > 0
                            ? 'Cannot delete while frames reference this type'
                            : 'Delete frame type'
                        }
                        onClick={() => handleDelete(ft)}
                        className="inline-flex items-center gap-1 border border-border-erp bg-surface px-2 py-1 text-[11px] font-medium text-status-out hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Trash2 className="h-3 w-3" strokeWidth={1.5} />
                        <span>Delete</span>
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
