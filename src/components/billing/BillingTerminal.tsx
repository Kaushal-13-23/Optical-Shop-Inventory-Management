'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Download, Mail, MessageSquare, Minus, Plus, Printer, Trash2 } from 'lucide-react';
import { formatIstDisplay } from '@/lib/dates';
import { computeInvoiceTotals, formatInr, formatInrNumber } from '@/lib/money';
import { normalizePhone, normalizeSku } from '@/lib/sanitize';
import type {
  CatalogItem,
  FinalizeInvoiceResult,
  PriceChangeNotice,
} from '@/services/billing.service';

interface BillingTerminalProps {
  initialCatalog: CatalogItem[];
  defaultCountryCode: string;
}

interface CartLine {
  sku_code: string;
  category: 'LENS' | 'FRAME';
  name: string;
  unit_price: number;
  stock_qty: number;
  qty: number;
}

export function BillingTerminal({ initialCatalog, defaultCountryCode }: BillingTerminalProps) {
  const skuInputRef = useRef<HTMLInputElement>(null);

  const [catalog, setCatalog] = useState<CatalogItem[]>(initialCatalog);
  const catalogBySku = useMemo(() => {
    return new Map(catalog.map((item) => [item.sku_code, item]));
  }, [catalog]);

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [discountInput, setDiscountInput] = useState('0');

  const [skuQuery, setSkuQuery] = useState('');
  const [skuError, setSkuError] = useState<string | null>(null);
  const [lines, setLines] = useState<CartLine[]>([]);

  const [formError, setFormError] = useState<string | null>(null);
  const [priceChanges, setPriceChanges] = useState<PriceChangeNotice[] | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [completed, setCompleted] = useState<FinalizeInvoiceResult | null>(null);

  useEffect(() => {
    skuInputRef.current?.focus();
  }, []);

  const discountValue = useMemo(() => {
    const trimmed = discountInput.trim();
    if (!trimmed) return 0;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : Number.NaN;
  }, [discountInput]);

  const totals = useMemo(() => {
    if (lines.length === 0) {
      return { subtotal: 0, discount: 0, grandTotal: 0, error: null as string | null };
    }
    if (!Number.isFinite(discountValue) || discountValue < 0) {
      const base = computeInvoiceTotals(
        lines.map((l) => ({ qty: l.qty, unitPrice: l.unit_price })),
        0,
      );
      return {
        subtotal: base.subtotal,
        discount: 0,
        grandTotal: base.subtotal,
        error: 'Discount must be a non-negative amount.',
      };
    }
    try {
      const calc = computeInvoiceTotals(
        lines.map((l) => ({ qty: l.qty, unitPrice: l.unit_price })),
        discountValue,
      );
      return {
        subtotal: calc.subtotal,
        discount: calc.discount,
        grandTotal: calc.grandTotal,
        error: null as string | null,
      };
    } catch (err) {
      const base = computeInvoiceTotals(
        lines.map((l) => ({ qty: l.qty, unitPrice: l.unit_price })),
        0,
      );
      return {
        subtotal: base.subtotal,
        discount: discountValue,
        grandTotal: base.subtotal,
        error: err instanceof Error ? err.message : 'Invalid discount.',
      };
    }
  }, [lines, discountValue]);

  function addSkuFromInput(rawSku: string) {
    setSkuError(null);
    setFormError(null);
    setPriceChanges(null);
    setConfirming(false);

    const sku = normalizeSku(rawSku);
    if (!sku) {
      setSkuError('Enter or scan a SKU code.');
      skuInputRef.current?.focus();
      return;
    }

    const item = catalogBySku.get(sku);
    if (!item) {
      setSkuError(`SKU "${sku}" not found or archived.`);
      skuInputRef.current?.focus();
      return;
    }
    if (item.stock_qty <= 0) {
      setSkuError(`SKU "${sku}" is out of stock.`);
      skuInputRef.current?.focus();
      return;
    }

    const existing = lines.find((l) => l.sku_code === sku);
    if (existing) {
      if (existing.qty + 1 > item.stock_qty) {
        setSkuError(`Insufficient stock for "${sku}" (available ${item.stock_qty}).`);
        skuInputRef.current?.focus();
        return;
      }
      setLines((prev) => prev.map((l) => (l.sku_code === sku ? { ...l, qty: l.qty + 1 } : l)));
    } else {
      setLines((prev) => [
        ...prev,
        {
          sku_code: item.sku_code,
          category: item.category,
          name: item.name,
          unit_price: item.unit_price,
          stock_qty: item.stock_qty,
          qty: 1,
        },
      ]);
    }

    setSkuQuery('');
    skuInputRef.current?.focus();
  }

  function handleSkuFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    addSkuFromInput(skuQuery);
  }

  function updateLineQty(sku: string, nextQty: number) {
    setFormError(null);
    setSkuError(null);
    setConfirming(false);

    const target = lines.find((l) => l.sku_code === sku);
    if (!target) return;

    if (!Number.isInteger(nextQty) || nextQty < 1) {
      setSkuError(`${sku}: quantity must be a positive whole number.`);
      return;
    }
    if (nextQty > target.stock_qty) {
      setSkuError(`Insufficient stock for "${sku}" (available ${target.stock_qty}).`);
      return;
    }

    setLines((prev) => prev.map((l) => (l.sku_code === sku ? { ...l, qty: nextQty } : l)));
  }

  function removeLine(sku: string) {
    setConfirming(false);
    setLines((prev) => prev.filter((l) => l.sku_code !== sku));
    skuInputRef.current?.focus();
  }

  function validateBeforeConfirm(): boolean {
    setFormError(null);
    if (!customerName.trim()) {
      setFormError('Customer name is required.');
      return false;
    }
    const phoneCheck = normalizePhone(customerPhone, defaultCountryCode);
    if (!phoneCheck.valid) {
      setFormError(phoneCheck.error ?? 'Enter a valid mobile number.');
      return false;
    }
    if (customerEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail.trim())) {
      setFormError('Enter a valid email address or leave it blank.');
      return false;
    }
    if (lines.length === 0) {
      setFormError('Add at least one item before generating a bill.');
      return false;
    }
    if (totals.error) {
      setFormError(totals.error);
      return false;
    }
    return true;
  }

  async function refreshCatalogAfterSale() {
    try {
      const res = await fetch('/api/catalog/lookup', { cache: 'no-store' });
      if (res.ok) {
        const json = (await res.json()) as { items?: CatalogItem[] };
        if (json.items) {
          setCatalog(json.items);
        }
      }
    } catch {
      // Non-blocking refresh
    }
  }

  async function handleFinalizeBill() {
    if (!validateBeforeConfirm()) return;

    setSubmitting(true);
    setFormError(null);
    setPriceChanges(null);

    try {
      const res = await fetch('/api/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_name: customerName.trim(),
          customer_phone: customerPhone.trim(),
          customer_email: customerEmail.trim(),
          discount: totals.discount,
          items: lines.map((l) => ({
            sku_code: l.sku_code,
            qty: l.qty,
            expected_unit_price: l.unit_price,
          })),
        }),
      });

      const body = (await res.json()) as FinalizeInvoiceResult & {
        error?: {
          message?: string;
          details?: {
            issues?: string[];
            price_changes?: PriceChangeNotice[];
            fields?: Record<string, string>;
          };
        };
      };

      if (!res.ok) {
        if (res.status === 409 && body.error?.details?.price_changes) {
          const changes = body.error.details.price_changes;
          setPriceChanges(changes);
          setLines((prev) =>
            prev.map((l) => {
              const ch = changes.find((c) => c.sku_code === l.sku_code);
              return ch ? { ...l, unit_price: ch.current_unit_price } : l;
            }),
          );
          setConfirming(false);
          setFormError(body.error.message ?? 'Catalog prices changed. Please review and confirm.');
          return;
        }

        const issues = body.error?.details?.issues;
        const fieldMsg = body.error?.details?.fields
          ? Object.values(body.error.details.fields)[0]
          : undefined;
        setConfirming(false);
        setFormError(
          issues?.length
            ? issues.join(' | ')
            : (fieldMsg ?? body.error?.message ?? 'Failed to generate bill.'),
        );
        return;
      }

      setCompleted(body);
      setConfirming(false);
      await refreshCatalogAfterSale();
    } catch {
      setFormError('Unable to reach server. Nothing was charged.');
      setConfirming(false);
    } finally {
      setSubmitting(false);
    }
  }

  function handleNewBill() {
    setCustomerName('');
    setCustomerPhone('');
    setCustomerEmail('');
    setDiscountInput('0');
    setSkuQuery('');
    setSkuError(null);
    setLines([]);
    setFormError(null);
    setPriceChanges(null);
    setConfirming(false);
    setCompleted(null);
    setTimeout(() => skuInputRef.current?.focus(), 0);
  }

  if (completed) {
    return (
      <div className="max-w-3xl space-y-4">
        <div className="border border-status-in/40 bg-surface p-6">
          <p className="font-mono text-xs uppercase tracking-wider text-status-in">
            Bill Generated Successfully
          </p>
          <h1 className="mt-1 font-mono text-2xl font-semibold tabular-nums text-ink">
            {completed.invoice.invoice_no}
          </h1>
          <p className="mt-1 text-xs text-ink/70">
            {formatIstDisplay(completed.invoice.date_time)} IST | Customer:{' '}
            {completed.invoice.customer_name} ({completed.invoice.customer_phone})
          </p>

          {completed.stock_log_warning ? (
            <div className="mt-3 border border-status-low/40 bg-status-low/5 px-3 py-2 text-xs text-status-low">
              Warning: invoice recorded and stock updated, but Stock_Logs append failed. Check
              server logs for reconciliation.
            </div>
          ) : null}

          <div className="mt-4 border border-border-erp">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-border-erp bg-canvas text-left uppercase text-ink/70">
                  <th className="px-3 py-2">SKU</th>
                  <th className="px-3 py-2">Description</th>
                  <th className="px-3 py-2 text-right">Qty</th>
                  <th className="px-3 py-2 text-right">Rate (INR)</th>
                  <th className="px-3 py-2 text-right">Amount (INR)</th>
                </tr>
              </thead>
              <tbody>
                {completed.items.map((item) => (
                  <tr key={item.sku_code} className="border-b border-border-erp last:border-0">
                    <td className="px-3 py-2 font-mono tabular-nums">{item.sku_code}</td>
                    <td className="px-3 py-2">{item.name}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{item.qty}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {formatInrNumber(item.unit_price)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {formatInrNumber(item.line_total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-4 flex flex-col items-end gap-1 font-mono text-xs tabular-nums">
            <div className="flex w-56 justify-between text-ink/80">
              <span>Subtotal</span>
              <span>{formatInr(completed.invoice.subtotal)}</span>
            </div>
            <div className="flex w-56 justify-between text-ink/80">
              <span>Discount</span>
              <span>{formatInr(completed.invoice.discount)}</span>
            </div>
            <div className="flex w-56 justify-between border-t border-border-erp pt-1.5 text-sm font-semibold text-ink">
              <span>Grand Total</span>
              <span>{formatInr(completed.invoice.grand_total)}</span>
            </div>
          </div>

          <div className="mt-5 border-t border-border-erp pt-4">
            <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-ink/60">
              Invoice Dispatch (Available after Phase 5)
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled
                className="inline-flex cursor-not-allowed items-center gap-1.5 border border-border-erp bg-canvas px-3 py-1.5 text-xs text-ink/45"
              >
                <Printer className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>Print Bill (Available after Phase 5)</span>
              </button>
              <button
                type="button"
                disabled
                className="inline-flex cursor-not-allowed items-center gap-1.5 border border-border-erp bg-canvas px-3 py-1.5 text-xs text-ink/45"
              >
                <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>Download PDF (Available after Phase 5)</span>
              </button>
              <button
                type="button"
                disabled
                className="inline-flex cursor-not-allowed items-center gap-1.5 border border-border-erp bg-canvas px-3 py-1.5 text-xs text-ink/45"
              >
                <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>Send via WhatsApp (Available after Phase 5)</span>
              </button>
              <button
                type="button"
                disabled
                className="inline-flex cursor-not-allowed items-center gap-1.5 border border-border-erp bg-canvas px-3 py-1.5 text-xs text-ink/45"
              >
                <Mail className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>Send via Email (Available after Phase 5)</span>
              </button>
            </div>
          </div>

          <div className="mt-5">
            <button
              type="button"
              onClick={handleNewBill}
              className="border border-ink bg-ink px-4 py-2 text-xs font-medium text-surface hover:bg-ink/90"
            >
              New Bill
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-ink">Non-GST POS Billing</h1>
        <p className="text-xs text-ink/70">
          Scan or type a SKU and press Enter to add items. Preloaded catalog ({catalog.length}{' '}
          active SKUs) for instant lookup.
        </p>
      </div>

      {/* Customer Details */}
      <section className="grid grid-cols-1 gap-3 border border-border-erp bg-surface p-4 md:grid-cols-3">
        <div>
          <label htmlFor="cust_name" className="mb-1 block text-xs font-medium text-ink">
            Customer Name *
          </label>
          <input
            id="cust_name"
            type="text"
            required
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            placeholder="Full name"
            className="w-full border border-border-erp bg-surface px-3 py-1.5 text-sm text-ink focus:border-accent focus:outline-none"
          />
        </div>
        <div>
          <label htmlFor="cust_phone" className="mb-1 block text-xs font-medium text-ink">
            Mobile Number *
          </label>
          <input
            id="cust_phone"
            type="tel"
            required
            value={customerPhone}
            onChange={(e) => setCustomerPhone(e.target.value)}
            placeholder="10-digit mobile"
            className="w-full border border-border-erp bg-surface px-3 py-1.5 font-mono text-sm tabular-nums text-ink focus:border-accent focus:outline-none"
          />
        </div>
        <div>
          <label htmlFor="cust_email" className="mb-1 block text-xs font-medium text-ink">
            Email (optional)
          </label>
          <input
            id="cust_email"
            type="email"
            value={customerEmail}
            onChange={(e) => setCustomerEmail(e.target.value)}
            placeholder="customer@example.com"
            className="w-full border border-border-erp bg-surface px-3 py-1.5 text-sm text-ink focus:border-accent focus:outline-none"
          />
        </div>
      </section>

      {/* SKU Auto-Fetch / Barcode Input */}
      <form
        onSubmit={handleSkuFormSubmit}
        className="flex flex-wrap items-center gap-2 border border-border-erp bg-surface p-3"
        noValidate
      >
        <input
          ref={skuInputRef}
          id="sku_lookup"
          list="active-catalog-skus"
          type="text"
          value={skuQuery}
          onChange={(e) => setSkuQuery(e.target.value.toUpperCase())}
          placeholder="Scan or enter SKU code (e.g. LNS-ARC-001) and press Enter"
          className="min-w-[260px] flex-1 border border-border-erp bg-surface px-3 py-2 font-mono text-sm uppercase text-ink focus:border-accent focus:outline-none"
        />
        <datalist id="active-catalog-skus">
          {catalog.map((item) => (
            <option key={item.sku_code} value={item.sku_code}>
              {item.category} - {item.name} (Stock: {item.stock_qty})
            </option>
          ))}
        </datalist>
        <button
          type="submit"
          className="border border-accent bg-accent px-4 py-2 text-xs font-medium text-surface hover:bg-accent/90"
        >
          Add Item
        </button>
      </form>

      {skuError ? (
        <div
          role="alert"
          className="border border-status-out/40 bg-status-out/5 px-3 py-2 text-xs font-medium text-status-out"
        >
          {skuError}
        </div>
      ) : null}

      {priceChanges ? (
        <div className="border border-status-low/40 bg-status-low/5 px-3 py-2 text-xs text-status-low">
          Prices updated from server catalog:{' '}
          {priceChanges
            .map(
              (c) =>
                `${c.sku_code} (${formatInr(c.expected_unit_price)} -> ${formatInr(
                  c.current_unit_price,
                )})`,
            )
            .join(', ')}
          . Review the updated totals and click Generate Bill to confirm.
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Line Items Table */}
        <div className="overflow-x-auto border border-border-erp bg-surface lg:col-span-2">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border-erp bg-canvas font-medium uppercase tracking-wide text-ink/70">
                <th className="px-3 py-2.5">SKU</th>
                <th className="px-3 py-2.5">Category</th>
                <th className="px-3 py-2.5">Description</th>
                <th className="px-3 py-2.5 text-right">Stock</th>
                <th className="px-3 py-2.5 text-right">Qty</th>
                <th className="px-3 py-2.5 text-right">Rate (INR)</th>
                <th className="px-3 py-2.5 text-right">Amount (INR)</th>
                <th className="px-3 py-2.5 text-right">Remove</th>
              </tr>
            </thead>
            <tbody>
              {lines.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-3 py-10 text-center text-xs text-ink/60">
                    No items added yet. Scan or type a SKU above to begin billing.
                  </td>
                </tr>
              ) : (
                lines.map((line) => (
                  <tr key={line.sku_code} className="border-b border-border-erp last:border-b-0">
                    <td className="px-3 py-2 font-mono font-medium tabular-nums text-ink">
                      {line.sku_code}
                    </td>
                    <td className="px-3 py-2 text-ink/75">{line.category}</td>
                    <td className="px-3 py-2 text-ink">{line.name}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-ink/70">
                      {line.stock_qty}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Decrease quantity for ${line.sku_code}`}
                          onClick={() => updateLineQty(line.sku_code, line.qty - 1)}
                          disabled={line.qty <= 1}
                          className="border border-border-erp p-1 hover:bg-canvas disabled:opacity-40"
                        >
                          <Minus className="h-3 w-3" strokeWidth={1.5} />
                        </button>
                        <input
                          type="number"
                          min={1}
                          max={line.stock_qty}
                          step={1}
                          aria-label={`Quantity for ${line.sku_code}`}
                          value={line.qty}
                          onChange={(e) => {
                            const val = Number.parseInt(e.target.value, 10);
                            if (Number.isFinite(val)) updateLineQty(line.sku_code, val);
                          }}
                          className="h-6 w-12 border border-border-erp bg-surface px-1 text-right font-mono text-xs tabular-nums focus:border-accent focus:outline-none"
                        />
                        <button
                          type="button"
                          aria-label={`Increase quantity for ${line.sku_code}`}
                          onClick={() => updateLineQty(line.sku_code, line.qty + 1)}
                          disabled={line.qty >= line.stock_qty}
                          className="border border-border-erp p-1 hover:bg-canvas disabled:opacity-40"
                        >
                          <Plus className="h-3 w-3" strokeWidth={1.5} />
                        </button>
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-ink">
                      {formatInrNumber(line.unit_price)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-medium tabular-nums text-ink">
                      {formatInrNumber(line.qty * line.unit_price)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        aria-label={`Remove ${line.sku_code}`}
                        onClick={() => removeLine(line.sku_code)}
                        className="border border-border-erp p-1 text-status-out hover:bg-canvas"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Bill Summary (Non-GST) */}
        <aside className="flex flex-col justify-between border border-border-erp bg-surface p-4">
          <div className="space-y-3">
            <h2 className="text-sm font-semibold text-ink">Bill Summary</h2>

            <div className="flex items-center justify-between text-xs">
              <span className="text-ink/75">Subtotal</span>
              <span className="font-mono font-medium tabular-nums text-ink">
                {formatInr(totals.subtotal)}
              </span>
            </div>

            <div className="flex items-center justify-between gap-3 text-xs">
              <label htmlFor="flat_discount" className="text-ink/75">
                Flat Discount (INR)
              </label>
              <input
                id="flat_discount"
                type="number"
                min={0}
                step="0.01"
                value={discountInput}
                onChange={(e) => {
                  setConfirming(false);
                  setDiscountInput(e.target.value);
                }}
                className="w-28 border border-border-erp bg-surface px-2 py-1 text-right font-mono text-xs tabular-nums text-ink focus:border-accent focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between border-t border-border-erp pt-3">
              <span className="text-sm font-semibold text-ink">Grand Total</span>
              <span className="font-mono text-xl font-semibold tabular-nums text-ink">
                {formatInr(totals.grandTotal)}
              </span>
            </div>

            {totals.error ? (
              <p className="text-xs font-medium text-status-out">{totals.error}</p>
            ) : null}

            {formError ? (
              <div
                role="alert"
                className="border border-status-out/40 bg-status-out/5 px-3 py-2 text-xs text-status-out"
              >
                {formError}
              </div>
            ) : null}
          </div>

          <div className="mt-5 space-y-2">
            {!confirming ? (
              <button
                type="button"
                onClick={() => {
                  if (validateBeforeConfirm()) {
                    setConfirming(true);
                  }
                }}
                disabled={submitting || lines.length === 0}
                className="w-full border border-ink bg-ink px-4 py-2.5 text-sm font-medium text-surface hover:bg-ink/90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Generate Bill
              </button>
            ) : (
              <div className="space-y-2 border border-accent bg-accent/5 p-3">
                <p className="text-xs font-medium text-ink">
                  Confirm non-GST bill of{' '}
                  <span className="font-mono tabular-nums">{formatInr(totals.grandTotal)}</span> for{' '}
                  {customerName.trim()}?
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleFinalizeBill}
                    className="flex-1 border border-accent bg-accent px-3 py-1.5 text-xs font-medium text-surface hover:bg-accent/90 disabled:opacity-60"
                  >
                    {submitting ? 'Finalising...' : 'Confirm & Finalise'}
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setConfirming(false)}
                    className="border border-border-erp bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-canvas"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
