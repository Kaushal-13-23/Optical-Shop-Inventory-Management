import {
  getCachedDashboard,
  invalidateDashboardCache,
  setCachedDashboard,
} from '@/lib/dashboard-cache';
import { getTrailingIstDateKeys, nowIstIso, toIstDateKey, toIstMonthKey } from '@/lib/dates';
import { fromPaise, toPaise } from '@/lib/money';
import { readDashboardBundle } from '@/lib/sheets';
import { classifyStockStatus, type StockStatus } from '@/services/inventory.service';
import type {
  FrameRecord,
  FrameTypeRecord,
  InvoiceRecord,
  ItemCategory,
  LensRecord,
} from '@/types/domain';

export interface StockGroupPoint {
  label: string;
  category: ItemCategory;
  units: number;
}

export interface DailyRevenuePoint {
  date_key: string; // YYYY-MM-DD in IST
  label: string; // e.g. 20 Dec
  revenue_inr: number;
}

export interface LowStockActionItem {
  sku_code: string;
  category: ItemCategory;
  description: string;
  stock_qty: number;
  min_alert: number;
  stock_status: StockStatus;
}

export interface DashboardSnapshot {
  generated_at: string;
  kpis: {
    total_lens_units: number;
    total_frame_units: number;
    today_sales_inr: number;
    month_sales_inr: number;
    low_stock_count: number;
  };
  stock_by_group: {
    lenses: StockGroupPoint[];
    frames: StockGroupPoint[];
  };
  daily_revenue_30d: DailyRevenuePoint[];
  low_stock_items: LowStockActionItem[];
  skipped_invoice_rows: number;
}

const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function formatShortDateLabel(dateKey: string): string {
  const parts = dateKey.split('-');
  const monthIdx = Number.parseInt(parts[1] ?? '0', 10) - 1;
  const day = parts[2] ?? '';
  const month = MONTHS_SHORT[monthIdx] ?? '';
  return `${day} ${month}`;
}

/**
 * Pure dashboard aggregation function (FR-DASH-01 to 04, NFR-REL-02, DR-04).
 *
 * - Counts only ACTIVE items for remaining units and low-stock lists (DR-02).
 * - Low stock means stock_qty <= min_alert (includes Out of Stock).
 * - Sums invoice revenue in integer paise by IST calendar day and month.
 * - Zero-fills all trailing 30 IST days.
 * - Skips malformed invoice rows safely without throwing or logging PII/secrets.
 */
export function buildDashboardSnapshot(params: {
  lenses: ReadonlyArray<LensRecord>;
  frameTypes: ReadonlyArray<FrameTypeRecord>;
  frames: ReadonlyArray<FrameRecord>;
  invoices: ReadonlyArray<InvoiceRecord>;
  now?: Date;
}): DashboardSnapshot {
  const now = params.now ?? new Date();
  const todayKey = toIstDateKey(now);
  const currentMonthKey = toIstMonthKey(now);
  const trailing30Keys = getTrailingIstDateKeys(30, now);

  const typeNameById = new Map<string, string>(
    params.frameTypes.map((ft) => [ft.type_id, ft.type_name]),
  );

  // Active lenses & frames aggregation
  let totalLensUnits = 0;
  let totalFrameUnits = 0;
  const lensVarietyTotals = new Map<string, number>();
  const frameTypeTotals = new Map<string, number>();
  const lowStockItems: LowStockActionItem[] = [];

  for (const lens of params.lenses) {
    if (lens.status !== 'ACTIVE') continue;
    const qty = Math.max(0, Math.trunc(lens.stock_qty));
    totalLensUnits += qty;

    const varietyLabel = lens.variety.trim() || 'Unspecified';
    lensVarietyTotals.set(varietyLabel, (lensVarietyTotals.get(varietyLabel) ?? 0) + qty);

    const status = classifyStockStatus(qty, lens.min_alert);
    if (status === 'LOW_STOCK' || status === 'OUT_OF_STOCK') {
      lowStockItems.push({
        sku_code: lens.sku_code,
        category: 'LENS',
        description: lens.spec_index ? `${lens.variety} (${lens.spec_index})` : lens.variety,
        stock_qty: qty,
        min_alert: lens.min_alert,
        stock_status: status,
      });
    }
  }

  for (const frame of params.frames) {
    if (frame.status !== 'ACTIVE') continue;
    const qty = Math.max(0, Math.trunc(frame.stock_qty));
    totalFrameUnits += qty;

    const typeName = typeNameById.get(frame.type_id) ?? 'Unknown';
    frameTypeTotals.set(typeName, (frameTypeTotals.get(typeName) ?? 0) + qty);

    const status = classifyStockStatus(qty, frame.min_alert);
    if (status === 'LOW_STOCK' || status === 'OUT_OF_STOCK') {
      lowStockItems.push({
        sku_code: frame.sku_code,
        category: 'FRAME',
        description: frame.color_size
          ? `${typeName} - ${frame.model_name} (${frame.color_size})`
          : `${typeName} - ${frame.model_name}`,
        stock_qty: qty,
        min_alert: frame.min_alert,
        stock_status: status,
      });
    }
  }

  lowStockItems.sort((a, b) => {
    if (a.stock_status !== b.stock_status) {
      return a.stock_status === 'OUT_OF_STOCK' ? -1 : 1;
    }
    if (a.stock_qty !== b.stock_qty) {
      return a.stock_qty - b.stock_qty;
    }
    return a.sku_code.localeCompare(b.sku_code);
  });

  // Revenue aggregation in integer paise by IST day/month
  const dailyPaise = new Map<string, number>(trailing30Keys.map((k) => [k, 0]));
  let todayPaise = 0;
  let monthPaise = 0;
  let skippedInvoiceRows = 0;

  for (let i = 0; i < params.invoices.length; i++) {
    const inv = params.invoices[i];
    if (!inv) {
      skippedInvoiceRows += 1;
      continue;
    }
    const parsedDate = new Date(inv.date_time);
    if (
      !inv.date_time ||
      Number.isNaN(parsedDate.getTime()) ||
      !Number.isFinite(inv.grand_total) ||
      inv.grand_total < 0
    ) {
      skippedInvoiceRows += 1;
      console.warn(
        `Dashboard skipped malformed invoice row at index ${i} (invalid timestamp or grand_total)`,
      );
      continue;
    }

    const amountPaise = toPaise(inv.grand_total);
    const invDateKey = toIstDateKey(parsedDate);
    const invMonthKey = invDateKey.slice(0, 7);

    if (invDateKey === todayKey) {
      todayPaise += amountPaise;
    }
    if (invMonthKey === currentMonthKey) {
      monthPaise += amountPaise;
    }
    if (dailyPaise.has(invDateKey)) {
      dailyPaise.set(invDateKey, (dailyPaise.get(invDateKey) ?? 0) + amountPaise);
    }
  }

  const lensesByVariety: StockGroupPoint[] = Array.from(lensVarietyTotals.entries())
    .map(([label, units]) => ({ label, category: 'LENS' as const, units }))
    .sort((a, b) => b.units - a.units || a.label.localeCompare(b.label));

  const framesByType: StockGroupPoint[] = Array.from(frameTypeTotals.entries())
    .map(([label, units]) => ({ label, category: 'FRAME' as const, units }))
    .sort((a, b) => b.units - a.units || a.label.localeCompare(b.label));

  const dailyRevenue30d: DailyRevenuePoint[] = trailing30Keys.map((dateKey) => ({
    date_key: dateKey,
    label: formatShortDateLabel(dateKey),
    revenue_inr: fromPaise(dailyPaise.get(dateKey) ?? 0),
  }));

  return {
    generated_at: nowIstIso(now),
    kpis: {
      total_lens_units: totalLensUnits,
      total_frame_units: totalFrameUnits,
      today_sales_inr: fromPaise(todayPaise),
      month_sales_inr: fromPaise(monthPaise),
      low_stock_count: lowStockItems.length,
    },
    stock_by_group: {
      lenses: lensesByVariety,
      frames: framesByType,
    },
    daily_revenue_30d: dailyRevenue30d,
    low_stock_items: lowStockItems,
    skipped_invoice_rows: skippedInvoiceRows,
  };
}

/**
 * Fetches dashboard snapshot using a single batchGet and caches up to 30 seconds
 * (NFR-PERF-02, NFR-PERF-04).
 */
export async function getDashboardSnapshot(options?: {
  forceRefresh?: boolean;
  now?: Date;
}): Promise<{ snapshot: DashboardSnapshot; cached: boolean }> {
  const now = options?.now ?? new Date();
  if (!options?.forceRefresh) {
    const cached = getCachedDashboard<DashboardSnapshot>(now.getTime());
    if (cached) {
      return { snapshot: cached, cached: true };
    }
  }

  const bundle = await readDashboardBundle();
  const snapshot = buildDashboardSnapshot({
    lenses: bundle.lenses.map((r) => r.data),
    frameTypes: bundle.frameTypes.map((r) => r.data),
    frames: bundle.frames.map((r) => r.data),
    invoices: bundle.invoices.map((r) => r.data),
    now,
  });

  setCachedDashboard(snapshot, now.getTime());
  return { snapshot, cached: false };
}

export { invalidateDashboardCache };
