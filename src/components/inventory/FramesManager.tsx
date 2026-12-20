'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { Archive, Pencil, Plus, RotateCcw, Search, X } from 'lucide-react';
import { InlineStockEditor } from '@/components/inventory/InlineStockEditor';
import { StockStatusBadge } from '@/components/inventory/StockStatusBadge';
import { formatInrNumber } from '@/lib/money';
import type { FrameWithDetails, StockStatus } from '@/services/inventory.service';
import type { FrameTypeRecord } from '@/types/domain';

interface FramesManagerProps {
  initialFrames: FrameWithDetails[];
  frameTypes: FrameTypeRecord[];
  isSuperAdmin: boolean;
}

interface FrameFormState {
  sku_code: string;
  type_id: string;
  model_name: string;
  color_size: string;
  unit_price: string;
  stock_qty: string;
  min_alert: string;
}

export function FramesManager({ initialFrames, frameTypes, isSuperAdmin }: FramesManagerProps) {
  const [frames, setFrames] = useState<FrameWithDetails[]>(initialFrames);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'' | StockStatus>('');
  const [showArchived, setShowArchived] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingSku, setEditingSku] = useState<string | null>(null);
  const [form, setForm] = useState<FrameFormState>({
    sku_code: '',
    type_id: frameTypes[0]?.type_id ?? '',
    model_name: '',
    color_size: '',
    unit_price: '',
    stock_qty: '0',
    min_alert: '3',
  });
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const visibleFrames = useMemo(() => {
    const q = search.trim().toLowerCase();
    return frames.filter((frame) => {
      if (!showArchived && frame.status === 'ARCHIVED') return false;
      if (typeFilter && frame.type_id !== typeFilter) return false;
      if (statusFilter && frame.stock_status !== statusFilter) return false;
      if (
        q &&
        !frame.sku_code.toLowerCase().includes(q) &&
        !frame.type_name.toLowerCase().includes(q) &&
        !frame.model_name.toLowerCase().includes(q) &&
        !frame.color_size.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [frames, search, typeFilter, statusFilter, showArchived]);

  function openCreateModal() {
    setForm({
      sku_code: '',
      type_id: frameTypes[0]?.type_id ?? '',
      model_name: '',
      color_size: '',
      unit_price: '',
      stock_qty: '0',
      min_alert: '3',
    });
    setEditingSku(null);
    setFormError(null);
    setModalMode('create');
  }

  function openEditModal(frame: FrameWithDetails) {
    setForm({
      sku_code: frame.sku_code,
      type_id: frame.type_id,
      model_name: frame.model_name,
      color_size: frame.color_size,
      unit_price: String(frame.unit_price),
      stock_qty: String(frame.stock_qty),
      min_alert: String(frame.min_alert),
    });
    setEditingSku(frame.sku_code);
    setFormError(null);
    setModalMode('edit');
  }

  function extractError(body: {
    error?: { message?: string; details?: { fields?: Record<string, string> } };
  }): string {
    const fieldMsg = body.error?.details?.fields
      ? Object.values(body.error.details.fields)[0]
      : undefined;
    return fieldMsg ?? body.error?.message ?? 'Request failed.';
  }

  async function handleSaveFrame(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setError(null);
    setNotice(null);

    if (!form.type_id) {
      setFormError('Select a frame type (create one on Frame Types first).');
      return;
    }
    const unitPrice = Number(form.unit_price);
    const minAlert = Number(form.min_alert);
    const stockQty = Number(form.stock_qty);
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      setFormError('Unit price must be a non-negative number.');
      return;
    }
    if (!Number.isInteger(minAlert) || minAlert < 0) {
      setFormError('Low-stock threshold must be a non-negative whole number.');
      return;
    }
    if (modalMode === 'create' && (!Number.isInteger(stockQty) || stockQty < 0)) {
      setFormError('Initial stock must be a non-negative whole number.');
      return;
    }

    setSaving(true);
    try {
      if (modalMode === 'create') {
        const res = await fetch('/api/frames', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sku_code: form.sku_code.trim().toUpperCase(),
            type_id: form.type_id,
            model_name: form.model_name.trim(),
            color_size: form.color_size.trim(),
            unit_price: unitPrice,
            stock_qty: stockQty,
            min_alert: minAlert,
          }),
        });
        const body = (await res.json()) as {
          frame?: FrameWithDetails;
          error?: { message?: string; details?: { fields?: Record<string, string> } };
        };
        if (!res.ok || !body.frame) {
          setFormError(extractError(body));
          return;
        }
        setFrames((prev) =>
          [...prev, body.frame!].sort((a, b) => a.sku_code.localeCompare(b.sku_code)),
        );
        setModalMode(null);
        setNotice(`Created frame SKU ${body.frame.sku_code}.`);
      } else if (modalMode === 'edit' && editingSku) {
        const res = await fetch(`/api/frames/${encodeURIComponent(editingSku)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type_id: form.type_id,
            model_name: form.model_name.trim(),
            color_size: form.color_size.trim(),
            unit_price: unitPrice,
            min_alert: minAlert,
          }),
        });
        const body = (await res.json()) as {
          frame?: FrameWithDetails;
          error?: { message?: string; details?: { fields?: Record<string, string> } };
        };
        if (!res.ok || !body.frame) {
          setFormError(extractError(body));
          return;
        }
        setFrames((prev) => prev.map((f) => (f.sku_code === editingSku ? body.frame! : f)));
        setModalMode(null);
        setNotice(`Updated frame SKU ${body.frame.sku_code}.`);
      }
    } catch {
      setFormError('Unable to reach server. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleArchive(frame: FrameWithDetails) {
    setError(null);
    setNotice(null);
    const nextStatus = frame.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE';
    try {
      const res = await fetch(`/api/frames/${encodeURIComponent(frame.sku_code)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      const body = (await res.json()) as {
        frame?: FrameWithDetails;
        error?: { message?: string; details?: { fields?: Record<string, string> } };
      };
      if (!res.ok || !body.frame) {
        setError(extractError(body));
        return;
      }
      setFrames((prev) => prev.map((f) => (f.sku_code === frame.sku_code ? body.frame! : f)));
      setNotice(
        nextStatus === 'ARCHIVED'
          ? `Archived frame SKU ${frame.sku_code}.`
          : `Restored frame SKU ${frame.sku_code}.`,
      );
    } catch {
      setError('Unable to reach server. Please try again.');
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Frame Inventory</h1>
          <p className="text-xs text-ink/70">
            Update frame stock quantities inline
            {isSuperAdmin ? ', add new SKUs, edit prices, or archive frames.' : '.'}
          </p>
        </div>
        {isSuperAdmin ? (
          <button
            type="button"
            disabled={frameTypes.length === 0}
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 border border-ink bg-ink px-3 py-2 text-xs font-medium text-surface hover:bg-ink/90 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Add Frame SKU</span>
          </button>
        ) : null}
      </div>

      {isSuperAdmin && frameTypes.length === 0 ? (
        <div className="border border-status-low/40 bg-status-low/5 px-3 py-2 text-xs text-status-low">
          No frame types exist yet. Create a frame type on the Frame Types page before adding frame
          SKUs.
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 border border-border-erp bg-surface p-3">
        <div className="relative min-w-[220px] flex-1">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink/50"
            strokeWidth={1.5}
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search SKU, frame type, model, or color"
            className="w-full border border-border-erp bg-surface py-1.5 pl-8 pr-3 text-xs text-ink focus:border-accent focus:outline-none"
          />
        </div>
        <select
          aria-label="Filter by frame type"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="border border-border-erp bg-surface px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
        >
          <option value="">All frame types</option>
          {frameTypes.map((t) => (
            <option key={t.type_id} value={t.type_id}>
              {t.type_name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by stock status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as '' | StockStatus)}
          className="border border-border-erp bg-surface px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
        >
          <option value="">All statuses</option>
          <option value="IN_STOCK">In Stock</option>
          <option value="LOW_STOCK">Low Stock</option>
          <option value="OUT_OF_STOCK">Out of Stock</option>
        </select>
        {isSuperAdmin ? (
          <label className="inline-flex cursor-pointer items-center gap-1.5 px-2 text-xs text-ink/80">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
              className="h-3.5 w-3.5 accent-accent"
            />
            <span>Show archived</span>
          </label>
        ) : null}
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
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-border-erp bg-canvas font-medium uppercase tracking-wide text-ink/70">
              <th className="px-3 py-2.5">SKU</th>
              <th className="px-3 py-2.5">Frame Type</th>
              <th className="px-3 py-2.5">Model</th>
              <th className="px-3 py-2.5">Color / Size</th>
              <th className="px-3 py-2.5 text-right">Price (INR)</th>
              <th className="px-3 py-2.5 text-right">Stock</th>
              <th className="px-3 py-2.5 text-right">Min Alert</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5">Update Stock</th>
              {isSuperAdmin ? <th className="px-3 py-2.5 text-right">Actions</th> : null}
            </tr>
          </thead>
          <tbody>
            {visibleFrames.length === 0 ? (
              <tr>
                <td
                  colSpan={isSuperAdmin ? 10 : 9}
                  className="px-3 py-8 text-center text-xs text-ink/60"
                >
                  No frame SKUs match the current filters.
                </td>
              </tr>
            ) : (
              visibleFrames.map((frame) => (
                <tr key={frame.sku_code} className="border-b border-border-erp last:border-b-0">
                  <td className="px-3 py-2 font-mono font-medium tabular-nums text-ink">
                    {frame.sku_code}
                  </td>
                  <td className="px-3 py-2 text-ink">{frame.type_name}</td>
                  <td className="px-3 py-2 text-ink">{frame.model_name}</td>
                  <td className="px-3 py-2 text-ink/80">{frame.color_size || '-'}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums text-ink">
                    {formatInrNumber(frame.unit_price)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono font-medium tabular-nums text-ink">
                    {frame.stock_qty}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums text-ink/70">
                    {frame.min_alert}
                  </td>
                  <td className="px-3 py-2">
                    <StockStatusBadge
                      status={frame.stock_status}
                      archived={frame.status === 'ARCHIVED'}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <InlineStockEditor
                      sku={frame.sku_code}
                      currentQty={frame.stock_qty}
                      endpoint={`/api/frames/${encodeURIComponent(frame.sku_code)}/stock`}
                      onUpdated={(nextQty, nextStatus, changed) => {
                        setError(null);
                        setFrames((prev) =>
                          prev.map((f) =>
                            f.sku_code === frame.sku_code
                              ? { ...f, stock_qty: nextQty, stock_status: nextStatus }
                              : f,
                          ),
                        );
                        setNotice(
                          changed
                            ? `Updated stock for ${frame.sku_code} to ${nextQty}.`
                            : `No change for ${frame.sku_code} (already ${nextQty}).`,
                        );
                      }}
                      onError={(msg) => {
                        setNotice(null);
                        setError(msg);
                      }}
                    />
                  </td>
                  {isSuperAdmin ? (
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(frame)}
                          className="inline-flex items-center gap-1 border border-border-erp bg-surface px-2 py-1 text-[11px] font-medium text-ink hover:bg-canvas"
                        >
                          <Pencil className="h-3 w-3" strokeWidth={1.5} />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleArchive(frame)}
                          className="inline-flex items-center gap-1 border border-border-erp bg-surface px-2 py-1 text-[11px] font-medium text-ink hover:bg-canvas"
                        >
                          {frame.status === 'ACTIVE' ? (
                            <>
                              <Archive className="h-3 w-3" strokeWidth={1.5} />
                              <span>Archive</span>
                            </>
                          ) : (
                            <>
                              <RotateCcw className="h-3 w-3" strokeWidth={1.5} />
                              <span>Restore</span>
                            </>
                          )}
                        </button>
                      </div>
                    </td>
                  ) : null}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Super Admin Create / Edit Modal */}
      {isSuperAdmin && modalMode ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="frame-modal-title"
        >
          <div className="w-full max-w-md border border-border-erp bg-surface">
            <div className="flex items-center justify-between border-b border-border-erp px-5 py-3">
              <h2 id="frame-modal-title" className="text-sm font-semibold text-ink">
                {modalMode === 'create' ? 'Add Frame SKU' : `Edit Frame: ${editingSku}`}
              </h2>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                aria-label="Close modal"
                className="p-1 text-ink/60 hover:text-ink"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>
            <form onSubmit={handleSaveFrame} className="space-y-3 p-5" noValidate>
              <div>
                <label htmlFor="frame_sku" className="mb-1 block text-xs font-medium">
                  SKU Code
                </label>
                <input
                  id="frame_sku"
                  type="text"
                  required
                  disabled={modalMode === 'edit'}
                  value={form.sku_code}
                  onChange={(e) => setForm({ ...form, sku_code: e.target.value.toUpperCase() })}
                  placeholder="FRM-ACE-104"
                  className="w-full border border-border-erp bg-surface px-3 py-1.5 font-mono text-sm uppercase focus:border-accent focus:outline-none disabled:bg-canvas"
                />
              </div>
              <div>
                <label htmlFor="frame_type" className="mb-1 block text-xs font-medium">
                  Frame Type
                </label>
                <select
                  id="frame_type"
                  required
                  value={form.type_id}
                  onChange={(e) => setForm({ ...form, type_id: e.target.value })}
                  className="w-full border border-border-erp bg-surface px-3 py-1.5 text-sm focus:border-accent focus:outline-none"
                >
                  {frameTypes.map((t) => (
                    <option key={t.type_id} value={t.type_id}>
                      {t.type_name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="frame_model" className="mb-1 block text-xs font-medium">
                  Model Name
                </label>
                <input
                  id="frame_model"
                  type="text"
                  required
                  value={form.model_name}
                  onChange={(e) => setForm({ ...form, model_name: e.target.value })}
                  placeholder="Classic Acetate 52"
                  className="w-full border border-border-erp bg-surface px-3 py-1.5 text-sm focus:border-accent focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="frame_color" className="mb-1 block text-xs font-medium">
                  Color / Size (optional)
                </label>
                <input
                  id="frame_color"
                  type="text"
                  value={form.color_size}
                  onChange={(e) => setForm({ ...form, color_size: e.target.value })}
                  placeholder="Matte Black / 52-18-140"
                  className="w-full border border-border-erp bg-surface px-3 py-1.5 text-sm focus:border-accent focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label htmlFor="frame_price" className="mb-1 block text-xs font-medium">
                    Price (INR)
                  </label>
                  <input
                    id="frame_price"
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    value={form.unit_price}
                    onChange={(e) => setForm({ ...form, unit_price: e.target.value })}
                    className="w-full border border-border-erp bg-surface px-2.5 py-1.5 text-right font-mono text-sm tabular-nums focus:border-accent focus:outline-none"
                  />
                </div>
                {modalMode === 'create' ? (
                  <div>
                    <label htmlFor="frame_stock" className="mb-1 block text-xs font-medium">
                      Initial Stock
                    </label>
                    <input
                      id="frame_stock"
                      type="number"
                      min={0}
                      step={1}
                      required
                      value={form.stock_qty}
                      onChange={(e) => setForm({ ...form, stock_qty: e.target.value })}
                      className="w-full border border-border-erp bg-surface px-2.5 py-1.5 text-right font-mono text-sm tabular-nums focus:border-accent focus:outline-none"
                    />
                  </div>
                ) : null}
                <div>
                  <label htmlFor="frame_min" className="mb-1 block text-xs font-medium">
                    Min Alert
                  </label>
                  <input
                    id="frame_min"
                    type="number"
                    min={0}
                    step={1}
                    required
                    value={form.min_alert}
                    onChange={(e) => setForm({ ...form, min_alert: e.target.value })}
                    className="w-full border border-border-erp bg-surface px-2.5 py-1.5 text-right font-mono text-sm tabular-nums focus:border-accent focus:outline-none"
                  />
                </div>
              </div>
              {formError ? (
                <p
                  role="alert"
                  className="border border-status-out/40 bg-status-out/5 px-3 py-2 text-xs text-status-out"
                >
                  {formError}
                </p>
              ) : null}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalMode(null)}
                  className="border border-border-erp bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-canvas"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="border border-ink bg-ink px-3 py-1.5 text-xs font-medium text-surface hover:bg-ink/90 disabled:opacity-60"
                >
                  {saving ? 'Saving...' : modalMode === 'create' ? 'Create Frame' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
