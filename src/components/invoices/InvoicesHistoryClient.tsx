'use client';

import { useState, type FormEvent } from 'react';
import { ChevronLeft, ChevronRight, Eye, Search, X } from 'lucide-react';
import { InvoiceDispatchActions } from '@/components/invoices/InvoiceDispatchActions';
import { formatIstDisplay } from '@/lib/dates';
import { formatInr, formatInrNumber } from '@/lib/money';
import { isPlaceholderPdfUrl } from '@/lib/whatsapp';
import type { InvoiceLineItem, InvoiceRecord } from '@/types/domain';

interface PaginatedInvoices {
  invoices: InvoiceRecord[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

interface InvoicesHistoryClientProps {
  initialData: PaginatedInvoices;
  shopName: string;
  defaultCountryCode: string;
}

function parseItemsJson(raw: string): InvoiceLineItem[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as InvoiceLineItem[]) : [];
  } catch {
    return [];
  }
}

export function InvoicesHistoryClient({
  initialData,
  shopName,
  defaultCountryCode,
}: InvoicesHistoryClientProps) {
  const [data, setData] = useState<PaginatedInvoices>(initialData);
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<InvoiceRecord | null>(null);

  async function loadPage(page: number) {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      qs.set('page', String(page));
      qs.set('pageSize', String(data.pageSize));
      if (search.trim()) qs.set('search', search.trim());
      if (fromDate) qs.set('from', fromDate);
      if (toDate) qs.set('to', toDate);

      const res = await fetch(`/api/invoices?${qs.toString()}`, { cache: 'no-store' });
      const body = (await res.json()) as PaginatedInvoices & { error?: { message?: string } };
      if (!res.ok) {
        setError(body.error?.message ?? 'Unable to load invoices.');
        return;
      }
      setData(body);
    } catch {
      setError('Unable to reach server. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  function handleFilterSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void loadPage(1);
  }

  function handleClearFilters() {
    setSearch('');
    setFromDate('');
    setToDate('');
    setLoading(true);
    setError(null);
    fetch(`/api/invoices?page=1&pageSize=${data.pageSize}`, { cache: 'no-store' })
      .then(async (res) => {
        const body = (await res.json()) as PaginatedInvoices & { error?: { message?: string } };
        if (!res.ok) {
          setError(body.error?.message ?? 'Unable to load invoices.');
          return;
        }
        setData(body);
      })
      .catch(() => setError('Unable to reach server. Please try again.'))
      .finally(() => setLoading(false));
  }

  const selectedItems = selected ? parseItemsJson(selected.items_json) : [];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-ink">Invoice History</h1>
        <p className="text-xs text-ink/70">
          Immutable non-GST retail invoices. Open any bill to view line items, print, download PDF,
          or re-send via WhatsApp.
        </p>
      </div>

      {/* Filters */}
      <form
        onSubmit={handleFilterSubmit}
        className="flex flex-wrap items-end gap-2 border border-border-erp bg-surface p-3"
      >
        <div className="relative min-w-[220px] flex-1">
          <label htmlFor="inv_search" className="mb-1 block text-[11px] font-medium text-ink/70">
            Search
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink/50"
              strokeWidth={1.5}
            />
            <input
              id="inv_search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Invoice number, customer name, or mobile"
              className="w-full border border-border-erp bg-surface py-1.5 pl-8 pr-3 text-xs text-ink focus:border-accent focus:outline-none"
            />
          </div>
        </div>
        <div>
          <label htmlFor="inv_from" className="mb-1 block text-[11px] font-medium text-ink/70">
            From Date (IST)
          </label>
          <input
            id="inv_from"
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="border border-border-erp bg-surface px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
          />
        </div>
        <div>
          <label htmlFor="inv_to" className="mb-1 block text-[11px] font-medium text-ink/70">
            To Date (IST)
          </label>
          <input
            id="inv_to"
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="border border-border-erp bg-surface px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="border border-ink bg-ink px-3 py-1.5 text-xs font-medium text-surface hover:bg-ink/90 disabled:opacity-60"
        >
          Apply
        </button>
        <button
          type="button"
          onClick={handleClearFilters}
          className="border border-border-erp bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-canvas"
        >
          Clear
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

      <div className="overflow-x-auto border border-border-erp bg-surface">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-border-erp bg-canvas font-medium uppercase tracking-wide text-ink/70">
              <th className="px-3 py-2.5">Invoice No</th>
              <th className="px-3 py-2.5">Date &amp; Time (IST)</th>
              <th className="px-3 py-2.5">Customer</th>
              <th className="px-3 py-2.5">Mobile</th>
              <th className="px-3 py-2.5 text-right">Grand Total (INR)</th>
              <th className="px-3 py-2.5">Billed By</th>
              <th className="px-3 py-2.5">Document</th>
              <th className="px-3 py-2.5 text-right">View</th>
            </tr>
          </thead>
          <tbody>
            {data.invoices.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-3 py-8 text-center text-xs text-ink/60">
                  No invoices match your search criteria.
                </td>
              </tr>
            ) : (
              data.invoices.map((inv) => {
                const placeholder = isPlaceholderPdfUrl(inv.pdf_url);
                return (
                  <tr key={inv.invoice_no} className="border-b border-border-erp last:border-b-0">
                    <td className="px-3 py-2 font-mono font-medium tabular-nums text-ink">
                      {inv.invoice_no}
                    </td>
                    <td className="px-3 py-2 font-mono tabular-nums text-ink/80">
                      {formatIstDisplay(inv.date_time)}
                    </td>
                    <td className="px-3 py-2 text-ink">{inv.customer_name}</td>
                    <td className="px-3 py-2 font-mono tabular-nums text-ink/80">
                      {inv.customer_phone}
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-medium tabular-nums text-ink">
                      {formatInrNumber(inv.grand_total)}
                    </td>
                    <td className="px-3 py-2 font-mono text-ink/80">{inv.billed_by}</td>
                    <td className="px-3 py-2">
                      {placeholder ? (
                        <span className="inline-block border border-status-low/40 bg-status-low/5 px-1.5 py-0.5 text-[10px] font-medium text-status-low">
                          Placeholder
                        </span>
                      ) : (
                        <span className="inline-block border border-status-in/40 bg-status-in/5 px-1.5 py-0.5 text-[10px] font-medium text-status-in">
                          Ready
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => setSelected(inv)}
                        className="inline-flex items-center gap-1 border border-border-erp bg-surface px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-canvas"
                      >
                        <Eye className="h-3 w-3" strokeWidth={1.5} />
                        <span>Details</span>
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div className="flex items-center justify-between text-xs text-ink/75">
        <span className="font-mono tabular-nums">
          Total: {data.total} invoice{data.total === 1 ? '' : 's'} | Page {data.page} of{' '}
          {data.totalPages}
        </span>
        <div className="inline-flex items-center gap-1.5">
          <button
            type="button"
            disabled={loading || data.page <= 1}
            onClick={() => loadPage(data.page - 1)}
            className="inline-flex items-center gap-1 border border-border-erp bg-surface px-2.5 py-1 hover:bg-canvas disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Prev</span>
          </button>
          <button
            type="button"
            disabled={loading || data.page >= data.totalPages}
            onClick={() => loadPage(data.page + 1)}
            className="inline-flex items-center gap-1 border border-border-erp bg-surface px-2.5 py-1 hover:bg-canvas disabled:opacity-40"
          >
            <span>Next</span>
            <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.5} />
          </button>
        </div>
      </div>

      {/* Detail Drawer */}
      {selected ? (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-ink/40"
          role="dialog"
          aria-modal="true"
        >
          <div className="flex h-full w-full max-w-xl flex-col border-l border-border-erp bg-surface">
            <div className="flex items-center justify-between border-b border-border-erp px-5 py-3">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-wider text-accent">
                  Immutable Invoice
                </p>
                <h2 className="font-mono text-base font-semibold tabular-nums text-ink">
                  {selected.invoice_no}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Close invoice drawer"
                className="p-1 text-ink/60 hover:text-ink"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              <div className="grid grid-cols-2 gap-3 border border-border-erp bg-canvas p-3 text-xs">
                <div>
                  <p className="text-[10px] font-medium uppercase text-ink/60">Customer</p>
                  <p className="font-medium text-ink">{selected.customer_name}</p>
                  <p className="font-mono tabular-nums text-ink/80">{selected.customer_phone}</p>
                </div>
                <div className="text-right">
                  <p className="text-[10px] font-medium uppercase text-ink/60">Issued (IST)</p>
                  <p className="font-mono tabular-nums text-ink">
                    {formatIstDisplay(selected.date_time)}
                  </p>
                  <p className="text-ink/70">Billed by: {selected.billed_by}</p>
                </div>
              </div>

              <div className="overflow-x-auto border border-border-erp">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-border-erp bg-canvas text-left uppercase text-ink/70">
                      <th className="px-3 py-2">SKU</th>
                      <th className="px-3 py-2">Description</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2 text-right">Rate</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedItems.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-3 py-4 text-center text-ink/60">
                          No line item details stored for this invoice.
                        </td>
                      </tr>
                    ) : (
                      selectedItems.map((item) => (
                        <tr
                          key={item.sku_code}
                          className="border-b border-border-erp last:border-0"
                        >
                          <td className="px-3 py-2 font-mono tabular-nums">{item.sku_code}</td>
                          <td className="px-3 py-2">{item.name}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {item.qty}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {formatInrNumber(item.unit_price)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {formatInrNumber(item.line_total)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-col items-end gap-1 font-mono text-xs tabular-nums">
                <div className="flex w-52 justify-between text-ink/80">
                  <span>Subtotal</span>
                  <span>{formatInr(selected.subtotal)}</span>
                </div>
                <div className="flex w-52 justify-between text-ink/80">
                  <span>Discount</span>
                  <span>{formatInr(selected.discount)}</span>
                </div>
                <div className="flex w-52 justify-between border-t border-border-erp pt-1.5 text-sm font-semibold text-ink">
                  <span>Grand Total</span>
                  <span>{formatInr(selected.grand_total)}</span>
                </div>
              </div>

              <div className="border-t border-border-erp pt-4">
                <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-ink/60">
                  Dispatch Actions
                </p>
                <InvoiceDispatchActions
                  invoiceNo={selected.invoice_no}
                  customerName={selected.customer_name}
                  customerPhone={selected.customer_phone}
                  grandTotal={selected.grand_total}
                  pdfUrl={selected.pdf_url}
                  shopName={shopName}
                  defaultCountryCode={defaultCountryCode}
                />
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
