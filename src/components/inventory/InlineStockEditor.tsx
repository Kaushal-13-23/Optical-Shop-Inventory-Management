'use client';

import { useState, type FormEvent } from 'react';
import { Check } from 'lucide-react';

interface InlineStockEditorProps {
  sku: string;
  currentQty: number;
  endpoint: string;
  onUpdated: (
    nextQty: number,
    nextStatus: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK',
    changed: boolean,
  ) => void;
  onError: (message: string) => void;
}

export function InlineStockEditor({
  sku,
  currentQty,
  endpoint,
  onUpdated,
  onError,
}: InlineStockEditorProps) {
  const [mode, setMode] = useState<'RESTOCK' | 'ADJUSTMENT'>('RESTOCK');
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) {
      onError(`${sku}: enter a non-negative whole number.`);
      return;
    }
    const qty = Number.parseInt(trimmed, 10);
    if (mode === 'RESTOCK' && qty <= 0) {
      onError(`${sku}: restock quantity must be at least 1.`);
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(endpoint, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, qty }),
      });
      const body = (await res.json()) as {
        lens?: { stock_qty: number; stock_status: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK' };
        frame?: { stock_qty: number; stock_status: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK' };
        changed?: boolean;
        error?: { message?: string; details?: { fields?: Record<string, string> } };
      };
      const updated = body.lens ?? body.frame;
      if (!res.ok || !updated) {
        const fieldMsg = body.error?.details?.fields
          ? Object.values(body.error.details.fields)[0]
          : undefined;
        onError(fieldMsg ?? body.error?.message ?? `${sku}: failed to update stock.`);
        return;
      }
      setValue('');
      onUpdated(updated.stock_qty, updated.stock_status, Boolean(body.changed));
    } catch {
      onError(`${sku}: unable to reach server.`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="inline-flex items-center gap-1" noValidate>
      <select
        aria-label={`Stock mode for ${sku}`}
        value={mode}
        onChange={(e) => setMode(e.target.value as 'RESTOCK' | 'ADJUSTMENT')}
        className="h-7 border border-border-erp bg-surface px-1 text-[11px] text-ink focus:border-accent focus:outline-none"
      >
        <option value="RESTOCK">Add</option>
        <option value="ADJUSTMENT">Set</option>
      </select>
      <input
        type="number"
        inputMode="numeric"
        min={mode === 'RESTOCK' ? 1 : 0}
        step={1}
        aria-label={`Stock quantity for ${sku}`}
        placeholder={mode === 'RESTOCK' ? '+qty' : String(currentQty)}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="h-7 w-16 border border-border-erp bg-surface px-1.5 text-right font-mono text-xs tabular-nums text-ink focus:border-accent focus:outline-none"
      />
      <button
        type="submit"
        disabled={saving}
        aria-label={`Save stock for ${sku}`}
        className="inline-flex h-7 w-7 items-center justify-center border border-border-erp bg-surface text-ink hover:border-accent hover:text-accent disabled:opacity-50"
      >
        <Check className="h-3.5 w-3.5" strokeWidth={1.5} />
      </button>
    </form>
  );
}
