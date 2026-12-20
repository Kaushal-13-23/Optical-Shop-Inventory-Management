'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { Archive, Pencil, Plus, RotateCcw, Search, X } from 'lucide-react';
import { InlineStockEditor } from '@/components/inventory/InlineStockEditor';
import { StockStatusBadge } from '@/components/inventory/StockStatusBadge';
import { formatInrNumber } from '@/lib/money';
import type { LensWithStatus, StockStatus } from '@/services/inventory.service';

interface LensesManagerProps {
  initialLenses: LensWithStatus[];
  initialVarieties: string[];
  isSuperAdmin: boolean;
}

interface LensFormState {
  sku_code: string;
  variety: string;
  spec_index: string;
  unit_price: string;
  stock_qty: string;
  min_alert: string;
}

const EMPTY_FORM: LensFormState = {
  sku_code: '',
  variety: '',
  spec_index: '',
  unit_price: '',
  stock_qty: '0',
  min_alert: '5',
};

export function LensesManager({
  initialLenses,
  initialVarieties,
  isSuperAdmin,
}: LensesManagerProps) {
  const [lenses, setLenses] = useState<LensWithStatus[]>(initialLenses);
  const [varieties, setVarieties] = useState<string[]>(initialVarieties);
  const [search, setSearch] = useState('');
  const [varietyFilter, setVarietyFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'' | StockStatus>('');
  const [showArchived, setShowArchived] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingSku, setEditingSku] = useState<string | null>(null);
  const [form, setForm] = useState<LensFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const visibleLenses = useMemo(() => {
    const q = search.trim().toLowerCase();
    const v = varietyFilter.trim().toLowerCase();
    return lenses.filter((lens) => {
      if (!showArchived && lens.status === 'ARCHIVED') return false;
      if (v && lens.variety.toLowerCase() !== v) return false;
      if (statusFilter && lens.stock_status !== statusFilter) return false;
      if (
        q &&
        !lens.sku_code.toLowerCase().includes(q) &&
        !lens.variety.toLowerCase().includes(q) &&
        !lens.spec_index.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [lenses, search, varietyFilter, statusFilter, showArchived]);

  function openCreateModal() {
    setForm(EMPTY_FORM);
    setEditingSku(null);
    setFormError(null);
    setModalMode('create');
  }

  function openEditModal(lens: LensWithStatus) {
    setForm({
      sku_code: lens.sku_code,
      variety: lens.variety,
      spec_index: lens.spec_index,
      unit_price: String(lens.unit_price),
      stock_qty: String(lens.stock_qty),
      min_alert: String(lens.min_alert),
    });
    setEditingSku(lens.sku_code);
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

  function registerVarietyIfNew(name: string) {
    const trimmed = name.trim();
    if (!trimmed) return;
    setVarieties((prev) =>
      prev.some((v) => v.toLowerCase() === trimmed.toLowerCase()) ? prev : [...prev, trimmed],
    );
  }

  async function handleSaveLens(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setError(null);
    setNotice(null);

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
        const res = await fetch('/api/lenses', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sku_code: form.sku_code.trim().toUpperCase(),
            variety: form.variety.trim(),
            spec_index: form.spec_index.trim(),
            unit_price: unitPrice,
            stock_qty: stockQty,
            min_alert: minAlert,
          }),
        });
        const body = (await res.json()) as {
          lens?: LensWithStatus;
          error?: { message?: string; details?: { fields?: Record<string, string> } };
        };
        if (!res.ok || !body.lens) {
          setFormError(extractError(body));
          return;
        }
        setLenses((prev) =>
          [...prev, body.lens!].sort((a, b) => a.sku_code.localeCompare(b.sku_code)),
        );
        registerVarietyIfNew(body.lens.variety);
        setModalMode(null);
        setNotice(`Created lens SKU ${body.lens.sku_code}.`);
      } else if (modalMode === 'edit' && editingSku) {
        const res = await fetch(`/api/lenses/${encodeURIComponent(editingSku)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            variety: form.variety.trim(),
            spec_index: form.spec_index.trim(),
            unit_price: unitPrice,
            min_alert: minAlert,
          }),
        });
        const body = (await res.json()) as {
          lens?: LensWithStatus;
          error?: { message?: string; details?: { fields?: Record<string, string> } };
        };
        if (!res.ok || !body.lens) {
          setFormError(extractError(body));
          return;
        }
        setLenses((prev) => prev.map((l) => (l.sku_code === editingSku ? body.lens! : l)));
        registerVarietyIfNew(body.lens.variety);
        setModalMode(null);
        setNotice(`Updated lens SKU ${body.lens.sku_code}.`);
      }
    } catch {
      setFormError('Unable to reach server. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleArchive(lens: LensWithStatus) {
    setError(null);
    setNotice(null);
    const nextStatus = lens.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE';
    try {
      const res = await fetch(`/api/lenses/${encodeURIComponent(lens.sku_code)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      const body = (await res.json()) as {
        lens?: LensWithStatus;
        error?: { message?: string; details?: { fields?: Record<string, string> } };
      };
      if (!res.ok || !body.lens) {
        setError(extractError(body));
        return;
      }
      setLenses((prev) => prev.map((l) => (l.sku_code === lens.sku_code ? body.lens! : l)));
      setNotice(
        nextStatus === 'ARCHIVED'
          ? `Archived lens SKU ${lens.sku_code}.`
          : `Restored lens SKU ${lens.sku_code}.`,
      );
    } catch {
      setError('Unable to reach server. Please try again.');
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Lens Inventory</h1>
          <p className="text-xs text-ink/70">
            Manage optical lens stock quantities
            {isSuperAdmin ? ', varieties, SKUs, and pricing.' : '.'}
          </p>
        </div>
        {isSuperAdmin ? (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 border border-ink bg-ink px-3 py-2 text-xs font-medium text-surface hover:bg-ink/90"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Add Lens SKU</span>
          </button>
        ) : null}
      </div>

      {/* Filters */}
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
            placeholder="Search SKU, variety, or index"
            className="w-full border border-border-erp bg-surface py-1.5 pl-8 pr-3 text-xs text-ink focus:border-accent focus:outline-none"
          />
        </div>
        <select
          aria-label="Filter by variety"
          value={varietyFilter}
          onChange={(e) => setVarietyFilter(e.target.value)}
          className="border border-border-erp bg-surface px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
        >
          <option value="">All varieties</option>
          {varieties.map((v) => (
            <option key={v} value={v}>
              {v}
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
              <th className="px-3 py-2.5">Variety</th>
              <th className="px-3 py-2.5">Spec / Index</th>
              <th className="px-3 py-2.5 text-right">Price (INR)</th>
              <th className="px-3 py-2.5 text-right">Stock</th>
              <th className="px-3 py-2.5 text-right">Min Alert</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5">Update Stock</th>
              {isSuperAdmin ? <th className="px-3 py-2.5 text-right">Actions</th> : null}
            </tr>
          </thead>
          <tbody>
            {visibleLenses.length === 0 ? (
              <tr>
                <td
                  colSpan={isSuperAdmin ? 9 : 8}
                  className="px-3 py-8 text-center text-xs text-ink/60"
                >
                  No lens SKUs match the current filters.
                </td>
              </tr>
            ) : (
              visibleLenses.map((lens) => (
                <tr key={lens.sku_code} className="border-b border-border-erp last:border-b-0">
                  <td className="px-3 py-2 font-mono font-medium tabular-nums text-ink">
                    {lens.sku_code}
                  </td>
                  <td className="px-3 py-2 text-ink">{lens.variety}</td>
                  <td className="px-3 py-2 text-ink/80">{lens.spec_index || '-'}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums text-ink">
                    {formatInrNumber(lens.unit_price)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono font-medium tabular-nums text-ink">
                    {lens.stock_qty}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums text-ink/70">
                    {lens.min_alert}
                  </td>
                  <td className="px-3 py-2">
                    <StockStatusBadge
                      status={lens.stock_status}
                      archived={lens.status === 'ARCHIVED'}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <InlineStockEditor
                      sku={lens.sku_code}
                      currentQty={lens.stock_qty}
                      endpoint={`/api/lenses/${encodeURIComponent(lens.sku_code)}/stock`}
                      onUpdated={(nextQty, nextStatus, changed) => {
                        setError(null);
                        setLenses((prev) =>
                          prev.map((l) =>
                            l.sku_code === lens.sku_code
                              ? { ...l, stock_qty: nextQty, stock_status: nextStatus }
                              : l,
                          ),
                        );
                        setNotice(
                          changed
                            ? `Updated stock for ${lens.sku_code} to ${nextQty}.`
                            : `No change for ${lens.sku_code} (already ${nextQty}).`,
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
                          onClick={() => openEditModal(lens)}
                          className="inline-flex items-center gap-1 border border-border-erp bg-surface px-2 py-1 text-[11px] font-medium text-ink hover:bg-canvas"
                        >
                          <Pencil className="h-3 w-3" strokeWidth={1.5} />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleArchive(lens)}
                          className="inline-flex items-center gap-1 border border-border-erp bg-surface px-2 py-1 text-[11px] font-medium text-ink hover:bg-canvas"
                        >
                          {lens.status === 'ACTIVE' ? (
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
          aria-labelledby="lens-modal-title"
        >
          <div className="w-full max-w-md border border-border-erp bg-surface">
            <div className="flex items-center justify-between border-b border-border-erp px-5 py-3">
              <h2 id="lens-modal-title" className="text-sm font-semibold text-ink">
                {modalMode === 'create' ? 'Add Lens SKU' : `Edit Lens: ${editingSku}`}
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
            <form onSubmit={handleSaveLens} className="space-y-3 p-5" noValidate>
              <div>
                <label htmlFor="lens_sku" className="mb-1 block text-xs font-medium">
                  SKU Code
                </label>
                <input
                  id="lens_sku"
                  type="text"
                  required
                  disabled={modalMode === 'edit'}
                  value={form.sku_code}
                  onChange={(e) => setForm({ ...form, sku_code: e.target.value.toUpperCase() })}
                  placeholder="LNS-AF-160"
                  className="w-full border border-border-erp bg-surface px-3 py-1.5 font-mono text-sm uppercase focus:border-accent focus:outline-none disabled:bg-canvas"
                />
              </div>
              <div>
                <label htmlFor="lens_variety" className="mb-1 block text-xs font-medium">
                  Variety (select standard or type custom)
                </label>
                <input
                  id="lens_variety"
                  list="lens-variety-options"
                  type="text"
                  required
                  value={form.variety}
                  onChange={(e) => setForm({ ...form, variety: e.target.value })}
                  placeholder="Anti-Fatigue"
                  className="w-full border border-border-erp bg-surface px-3 py-1.5 text-sm focus:border-accent focus:outline-none"
                />
                <datalist id="lens-variety-options">
                  {varieties.map((v) => (
                    <option key={v} value={v} />
                  ))}
                </datalist>
              </div>
              <div>
                <label htmlFor="lens_spec" className="mb-1 block text-xs font-medium">
                  Spec / Refractive Index (optional)
                </label>
                <input
                  id="lens_spec"
                  type="text"
                  value={form.spec_index}
                  onChange={(e) => setForm({ ...form, spec_index: e.target.value })}
                  placeholder="1.60"
                  className="w-full border border-border-erp bg-surface px-3 py-1.5 text-sm focus:border-accent focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label htmlFor="lens_price" className="mb-1 block text-xs font-medium">
                    Price (INR)
                  </label>
                  <input
                    id="lens_price"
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
                    <label htmlFor="lens_stock" className="mb-1 block text-xs font-medium">
                      Initial Stock
                    </label>
                    <input
                      id="lens_stock"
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
                  <label htmlFor="lens_min" className="mb-1 block text-xs font-medium">
                    Min Alert
                  </label>
                  <input
                    id="lens_min"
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
                  {saving ? 'Saving...' : modalMode === 'create' ? 'Create Lens' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
