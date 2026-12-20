'use client';

import { useState, type FormEvent } from 'react';
import { RefreshCw } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { StockStatusBadge } from '@/components/inventory/StockStatusBadge';
import { formatIstDisplay } from '@/lib/dates';
import { formatInr, formatInrNumber } from '@/lib/money';
import type { DashboardSnapshot, LowStockActionItem } from '@/services/dashboard.service';

interface DashboardClientProps {
  initialData: DashboardSnapshot | null;
  initialError?: string | null;
}

type ViewMode = 'chart' | 'table';
type StockTab = 'lenses' | 'frames';

export function DashboardClient({ initialData, initialError = null }: DashboardClientProps) {
  const [data, setData] = useState<DashboardSnapshot | null>(initialData);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const [notice, setNotice] = useState<string | null>(null);

  const [stockView, setStockView] = useState<ViewMode>('chart');
  const [stockTab, setStockTab] = useState<StockTab>('lenses');
  const [revenueView, setRevenueView] = useState<ViewMode>('chart');

  const [restockInputs, setRestockInputs] = useState<Record<string, string>>({});
  const [restockingSku, setRestockingSku] = useState<string | null>(null);

  async function refreshDashboard(force = true) {
    setLoading(true);
    setError(null);
    try {
      const url = force ? '/api/dashboard?refresh=true' : '/api/dashboard';
      const res = await fetch(url, { cache: 'no-store' });
      const body = (await res.json()) as DashboardSnapshot & {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? 'Unable to load dashboard data.');
        return;
      }
      setData(body);
    } catch {
      setError('Unable to reach server. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  async function handleRestock(item: LowStockActionItem, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    const raw = (restockInputs[item.sku_code] ?? '').trim();
    if (!/^\d+$/.test(raw)) {
      setError(`${item.sku_code}: enter a positive whole number to restock.`);
      return;
    }
    const qty = Number.parseInt(raw, 10);
    if (qty <= 0) {
      setError(`${item.sku_code}: restock quantity must be at least 1.`);
      return;
    }

    const endpoint =
      item.category === 'LENS'
        ? `/api/lenses/${encodeURIComponent(item.sku_code)}/stock`
        : `/api/frames/${encodeURIComponent(item.sku_code)}/stock`;

    setRestockingSku(item.sku_code);
    try {
      const res = await fetch(endpoint, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'RESTOCK', qty }),
      });
      const body = (await res.json()) as {
        error?: { message?: string; details?: { fields?: Record<string, string> } };
      };
      if (!res.ok) {
        const fieldMsg = body.error?.details?.fields
          ? Object.values(body.error.details.fields)[0]
          : undefined;
        setError(fieldMsg ?? body.error?.message ?? `${item.sku_code}: restock failed.`);
        return;
      }

      setRestockInputs((prev) => ({ ...prev, [item.sku_code]: '' }));
      setNotice(`Restocked ${qty} unit(s) for ${item.sku_code}.`);
      await refreshDashboard(true);
    } catch {
      setError(`${item.sku_code}: unable to reach server.`);
    } finally {
      setRestockingSku(null);
    }
  }

  const activeStockSeries = data
    ? stockTab === 'lenses'
      ? data.stock_by_group.lenses
      : data.stock_by_group.frames
    : [];

  const totalRevenue30d = data
    ? data.daily_revenue_30d.reduce((sum, d) => sum + d.revenue_inr, 0)
    : 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Operational Dashboard</h1>
          <p className="text-xs text-ink/70">
            {data ? (
              <>
                Last updated (IST):{' '}
                <span className="font-mono tabular-nums">
                  {formatIstDisplay(data.generated_at)}
                </span>
              </>
            ) : (
              'Live inventory and IST sales overview'
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => refreshDashboard(true)}
          disabled={loading}
          className="inline-flex items-center gap-1.5 border border-border-erp bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-canvas disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} strokeWidth={1.5} />
          <span>{loading ? 'Refreshing...' : 'Refresh'}</span>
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

      {data && data.skipped_invoice_rows > 0 ? (
        <div className="border border-status-low/40 bg-status-low/5 px-3 py-2 text-xs text-status-low">
          Note: {data.skipped_invoice_rows} malformed invoice row(s) were skipped from revenue
          totals. Check server logs for details.
        </div>
      ) : null}

      {!data ? (
        <div className="border border-border-erp bg-surface p-8 text-center text-sm text-ink/70">
          {loading ? 'Loading dashboard metrics...' : 'No dashboard data available.'}
        </div>
      ) : (
        <>
          {/* 5 KPI Cards (FR-DASH-01) */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="border border-border-erp bg-surface p-4">
              <p className="text-[11px] font-medium uppercase tracking-wide text-ink/65">
                Total Lens Units Remaining
              </p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-ink">
                {data.kpis.total_lens_units.toLocaleString('en-IN')}
              </p>
            </div>

            <div className="border border-border-erp bg-surface p-4">
              <p className="text-[11px] font-medium uppercase tracking-wide text-ink/65">
                Total Frame Units Remaining
              </p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-ink">
                {data.kpis.total_frame_units.toLocaleString('en-IN')}
              </p>
            </div>

            <div className="border border-border-erp bg-surface p-4">
              <p className="text-[11px] font-medium uppercase tracking-wide text-ink/65">
                Today&apos;s Sales (IST)
              </p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-ink">
                {formatInr(data.kpis.today_sales_inr)}
              </p>
            </div>

            <div className="border border-border-erp bg-surface p-4">
              <p className="text-[11px] font-medium uppercase tracking-wide text-ink/65">
                Current Month Sales (IST)
              </p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-ink">
                {formatInr(data.kpis.month_sales_inr)}
              </p>
            </div>

            <div className="border border-border-erp bg-surface p-4">
              <p className="text-[11px] font-medium uppercase tracking-wide text-ink/65">
                Low-Stock Items Count
              </p>
              <p
                className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
                  data.kpis.low_stock_count > 0 ? 'text-status-low' : 'text-status-in'
                }`}
              >
                {data.kpis.low_stock_count}
              </p>
            </div>
          </div>

          {/* Two Recharts Visualizations (FR-DASH-02, no gradients/emojis) */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {/* (a) Remaining Stock by Lens Variety / Frame Type */}
            <section className="border border-border-erp bg-surface p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-ink">
                    Remaining Stock by {stockTab === 'lenses' ? 'Lens Variety' : 'Frame Type'}
                  </h2>
                  <p className="text-[11px] text-ink/65">
                    ACTIVE catalog units grouped by{' '}
                    {stockTab === 'lenses' ? 'lens variety' : 'frame type'} (
                    {activeStockSeries.length} group{activeStockSeries.length === 1 ? '' : 's'}).
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="inline-flex border border-border-erp">
                    <button
                      type="button"
                      onClick={() => setStockTab('lenses')}
                      className={`px-2 py-1 text-[11px] font-medium ${
                        stockTab === 'lenses'
                          ? 'bg-accent text-surface'
                          : 'bg-surface text-ink/75 hover:bg-canvas'
                      }`}
                    >
                      Lenses
                    </button>
                    <button
                      type="button"
                      onClick={() => setStockTab('frames')}
                      className={`px-2 py-1 text-[11px] font-medium ${
                        stockTab === 'frames'
                          ? 'bg-ink text-surface'
                          : 'bg-surface text-ink/75 hover:bg-canvas'
                      }`}
                    >
                      Frames
                    </button>
                  </div>
                  <div className="inline-flex border border-border-erp">
                    <button
                      type="button"
                      onClick={() => setStockView('chart')}
                      className={`px-2 py-1 text-[11px] font-medium ${
                        stockView === 'chart'
                          ? 'bg-canvas text-ink'
                          : 'bg-surface text-ink/60 hover:bg-canvas'
                      }`}
                    >
                      Chart
                    </button>
                    <button
                      type="button"
                      onClick={() => setStockView('table')}
                      className={`px-2 py-1 text-[11px] font-medium ${
                        stockView === 'table'
                          ? 'bg-canvas text-ink'
                          : 'bg-surface text-ink/60 hover:bg-canvas'
                      }`}
                    >
                      Table
                    </button>
                  </div>
                </div>
              </div>

              {activeStockSeries.length === 0 ? (
                <div className="flex h-64 items-center justify-center border border-border-erp bg-canvas text-xs text-ink/60">
                  No active {stockTab === 'lenses' ? 'lens varieties' : 'frame types'} found.
                </div>
              ) : stockView === 'chart' ? (
                <div
                  className="h-64 w-full"
                  role="img"
                  aria-label={`Bar chart showing remaining ${
                    stockTab === 'lenses' ? 'lens units by variety' : 'frame units by type'
                  }. Toggle Table view for exact rows.`}
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={activeStockSeries}
                      margin={{ top: 8, right: 12, left: 0, bottom: 20 }}
                    >
                      <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 11, fill: '#0F172A' }}
                        axisLine={{ stroke: '#E2E8F0' }}
                        tickLine={false}
                        interval={0}
                        angle={-20}
                        textAnchor="end"
                        height={50}
                      />
                      <YAxis
                        tick={{ fontSize: 11, fill: '#0F172A' }}
                        axisLine={{ stroke: '#E2E8F0' }}
                        tickLine={false}
                        allowDecimals={false}
                      />
                      <Tooltip
                        cursor={{ fill: '#F8F9FA' }}
                        contentStyle={{
                          backgroundColor: '#FFFFFF',
                          border: '1px solid #E2E8F0',
                          fontSize: '12px',
                        }}
                      />
                      <Bar
                        dataKey="units"
                        name="Units"
                        fill={stockTab === 'lenses' ? '#0F766E' : '#0F172A'}
                        isAnimationActive={false}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="max-h-64 overflow-y-auto border border-border-erp">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-border-erp bg-canvas text-left uppercase text-ink/70">
                        <th className="px-3 py-2">
                          {stockTab === 'lenses' ? 'Lens Variety' : 'Frame Type'}
                        </th>
                        <th className="px-3 py-2 text-right">Units Remaining</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeStockSeries.map((point) => (
                        <tr key={point.label} className="border-b border-border-erp last:border-0">
                          <td className="px-3 py-1.5 text-ink">{point.label}</td>
                          <td className="px-3 py-1.5 text-right font-mono tabular-nums text-ink">
                            {point.units.toLocaleString('en-IN')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* (b) Daily Revenue - Trailing 30 Days (IST) */}
            <section className="border border-border-erp bg-surface p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-ink">
                    Daily Revenue (Trailing 30 Days, IST)
                  </h2>
                  <p className="text-[11px] text-ink/65">
                    30-day total:{' '}
                    <span className="font-mono font-medium tabular-nums text-ink">
                      {formatInr(totalRevenue30d)}
                    </span>
                    . Days with no sales are shown as zero.
                  </p>
                </div>
                <div className="inline-flex border border-border-erp">
                  <button
                    type="button"
                    onClick={() => setRevenueView('chart')}
                    className={`px-2 py-1 text-[11px] font-medium ${
                      revenueView === 'chart'
                        ? 'bg-canvas text-ink'
                        : 'bg-surface text-ink/60 hover:bg-canvas'
                    }`}
                  >
                    Chart
                  </button>
                  <button
                    type="button"
                    onClick={() => setRevenueView('table')}
                    className={`px-2 py-1 text-[11px] font-medium ${
                      revenueView === 'table'
                        ? 'bg-canvas text-ink'
                        : 'bg-surface text-ink/60 hover:bg-canvas'
                    }`}
                  >
                    Table
                  </button>
                </div>
              </div>

              {revenueView === 'chart' ? (
                <div
                  className="h-64 w-full"
                  role="img"
                  aria-label={`Bar chart showing daily sales revenue in INR for the trailing 30 IST days. Total is ${formatInr(
                    totalRevenue30d,
                  )}. Toggle Table view for exact daily values.`}
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={data.daily_revenue_30d}
                      margin={{ top: 8, right: 12, left: 0, bottom: 20 }}
                    >
                      <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 10, fill: '#0F172A' }}
                        axisLine={{ stroke: '#E2E8F0' }}
                        tickLine={false}
                        interval={4}
                      />
                      <YAxis
                        tick={{ fontSize: 11, fill: '#0F172A' }}
                        axisLine={{ stroke: '#E2E8F0' }}
                        tickLine={false}
                      />
                      <Tooltip
                        cursor={{ fill: '#F8F9FA' }}
                        formatter={(value) => [
                          formatInr(typeof value === 'number' ? value : Number(value ?? 0)),
                          'Revenue',
                        ]}
                        contentStyle={{
                          backgroundColor: '#FFFFFF',
                          border: '1px solid #E2E8F0',
                          fontSize: '12px',
                        }}
                      />
                      <Bar
                        dataKey="revenue_inr"
                        name="Revenue (INR)"
                        fill="#0F766E"
                        isAnimationActive={false}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="max-h-64 overflow-y-auto border border-border-erp">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-border-erp bg-canvas text-left uppercase text-ink/70">
                        <th className="px-3 py-2">Date (IST)</th>
                        <th className="px-3 py-2 text-right">Revenue (INR)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.daily_revenue_30d.map((point) => (
                        <tr
                          key={point.date_key}
                          className="border-b border-border-erp last:border-0"
                        >
                          <td className="px-3 py-1.5 font-mono tabular-nums text-ink">
                            {point.date_key}
                          </td>
                          <td className="px-3 py-1.5 text-right font-mono tabular-nums text-ink">
                            {formatInrNumber(point.revenue_inr)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          {/* Low-Stock Action Table (FR-DASH-03) */}
          <section className="border border-border-erp bg-surface">
            <div className="border-b border-border-erp px-4 py-3">
              <h2 className="text-sm font-semibold text-ink">Low-Stock Action Table</h2>
              <p className="text-[11px] text-ink/65">
                All ACTIVE SKUs with stock at or below their minimum alert threshold. Inline restock
                appends a RESTOCK record to Stock_Logs.
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-border-erp bg-canvas font-medium uppercase tracking-wide text-ink/70">
                    <th className="px-3 py-2.5">SKU</th>
                    <th className="px-3 py-2.5">Category</th>
                    <th className="px-3 py-2.5">Description</th>
                    <th className="px-3 py-2.5 text-right">Current Stock</th>
                    <th className="px-3 py-2.5 text-right">Min Alert</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5">Quick Restock</th>
                  </tr>
                </thead>
                <tbody>
                  {data.low_stock_items.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-3 py-8 text-center text-xs text-ink/60">
                        All active SKUs are above their minimum alert threshold.
                      </td>
                    </tr>
                  ) : (
                    data.low_stock_items.map((item) => (
                      <tr
                        key={`${item.category}-${item.sku_code}`}
                        className="border-b border-border-erp last:border-b-0"
                      >
                        <td className="px-3 py-2 font-mono font-medium tabular-nums text-ink">
                          {item.sku_code}
                        </td>
                        <td className="px-3 py-2 text-ink/80">{item.category}</td>
                        <td className="px-3 py-2 text-ink">{item.description}</td>
                        <td className="px-3 py-2 text-right font-mono font-medium tabular-nums text-ink">
                          {item.stock_qty}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-ink/70">
                          {item.min_alert}
                        </td>
                        <td className="px-3 py-2">
                          <StockStatusBadge status={item.stock_status} />
                        </td>
                        <td className="px-3 py-2">
                          <form
                            onSubmit={(e) => handleRestock(item, e)}
                            className="inline-flex items-center gap-1.5"
                            noValidate
                          >
                            <input
                              type="number"
                              inputMode="numeric"
                              min={1}
                              step={1}
                              aria-label={`Restock quantity for ${item.sku_code}`}
                              placeholder="+qty"
                              value={restockInputs[item.sku_code] ?? ''}
                              onChange={(e) =>
                                setRestockInputs((prev) => ({
                                  ...prev,
                                  [item.sku_code]: e.target.value,
                                }))
                              }
                              className="h-7 w-16 border border-border-erp bg-surface px-1.5 text-right font-mono text-xs tabular-nums text-ink focus:border-accent focus:outline-none"
                            />
                            <button
                              type="submit"
                              disabled={restockingSku === item.sku_code}
                              className="h-7 border border-ink bg-ink px-2.5 text-[11px] font-medium text-surface hover:bg-ink/90 disabled:opacity-50"
                            >
                              {restockingSku === item.sku_code ? 'Saving...' : 'Restock'}
                            </button>
                          </form>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
