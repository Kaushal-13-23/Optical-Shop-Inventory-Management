import { NextRequest } from 'next/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  FrameRecord,
  FrameTypeRecord,
  InvoiceRecord,
  LensRecord,
  StockLogRecord,
  UserRecord,
} from '@/types/domain';

const mockUsers: UserRecord[] = [];
const mockLenses: LensRecord[] = [];
const mockFrameTypes: FrameTypeRecord[] = [];
const mockFrames: FrameRecord[] = [];
const mockInvoices: InvoiceRecord[] = [];
const mockLogs: StockLogRecord[] = [];

const readDashboardBundleSpy = vi.fn(async () => ({
  lenses: mockLenses.map((data, idx) => ({ rowNumber: idx + 2, data })),
  frameTypes: mockFrameTypes.map((data, idx) => ({ rowNumber: idx + 2, data })),
  frames: mockFrames.map((data, idx) => ({ rowNumber: idx + 2, data })),
  invoices: mockInvoices.map((data, idx) => ({ rowNumber: idx + 2, data })),
}));

vi.mock('@/lib/sheets', () => ({
  listUsers: vi.fn(async () => mockUsers.map((data, idx) => ({ rowNumber: idx + 2, data }))),
  listLenses: vi.fn(async () => mockLenses.map((data, idx) => ({ rowNumber: idx + 2, data }))),
  readDashboardBundle: () => readDashboardBundleSpy(),
  batchUpdateStockCells: vi.fn(
    async (
      updates: ReadonlyArray<{
        category: 'LENS' | 'FRAME';
        rowNumber: number;
        stockQty: number;
        updatedAt: string;
      }>,
    ) => {
      for (const u of updates) {
        const idx = u.rowNumber - 2;
        if (u.category === 'LENS' && mockLenses[idx]) {
          mockLenses[idx] = { ...mockLenses[idx]!, stock_qty: u.stockQty, updated_at: u.updatedAt };
        }
      }
    },
  ),
  appendStockLogs: vi.fn(async (logs: StockLogRecord[]) => {
    mockLogs.push(...logs);
  }),
}));

import { GET as dashboardGet } from '@/app/api/dashboard/route';
import { PATCH as lensStockPatch } from '@/app/api/lenses/[sku]/stock/route';
import { SESSION_COOKIE_NAME, invalidateActiveUserCache, signSessionToken } from '@/lib/auth';
import { buildDashboardSnapshot, invalidateDashboardCache } from '@/services/dashboard.service';

const ORIGIN = 'http://localhost:3000';
let adminToken = '';

function makeRequest(
  path: string,
  options: { method?: string; body?: unknown; token?: string } = {},
): NextRequest {
  const headers = new Headers();
  headers.set('host', 'localhost:3000');
  headers.set('origin', ORIGIN);
  if (options.body !== undefined) {
    headers.set('content-type', 'application/json');
  }
  if (options.token) {
    headers.set('cookie', `${SESSION_COOKIE_NAME}=${options.token}`);
  }
  return new NextRequest(`${ORIGIN}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

function makeInvoice(dateTime: string, grandTotal: number, no = 'INV-TEST-0001'): InvoiceRecord {
  return {
    invoice_no: no,
    date_time: dateTime,
    customer_name: 'Test Customer',
    customer_phone: '9876543210',
    customer_email: '',
    items_json: '[]',
    subtotal: grandTotal,
    discount: 0,
    grand_total: grandTotal,
    billed_by: 'staff',
    pdf_url: 'https://example.com/inv.pdf',
  };
}

describe('buildDashboardSnapshot pure aggregation (FR-DASH-01 to 04, DR-04)', () => {
  it('handles IST midnight and month boundary accurately', () => {
    // Reference "now": 2026-12-01 00:15:00 IST (= 2026-11-30T18:45:00Z)
    const now = new Date('2026-11-30T18:45:00.000Z');
    const invoices: InvoiceRecord[] = [
      // 2026-11-30 23:59:59 IST -> previous day AND previous month!
      makeInvoice('2026-11-30T18:29:59.000Z', 1000.1, 'INV-202611-0099'),
      // 2026-12-01 00:00:00 IST -> today AND current month!
      makeInvoice('2026-11-30T18:30:00.000Z', 500.2, 'INV-202612-0001'),
      // 2026-12-01 00:10:00 IST -> today AND current month!
      makeInvoice('2026-11-30T18:40:00.000Z', 250.3, 'INV-202612-0002'),
    ];

    const snap = buildDashboardSnapshot({
      lenses: [],
      frameTypes: [],
      frames: [],
      invoices,
      now,
    });

    // Integer-paise precision check: 500.20 + 250.30 = 750.50
    expect(snap.kpis.today_sales_inr).toBe(750.5);
    expect(snap.kpis.month_sales_inr).toBe(750.5);
    expect(snap.daily_revenue_30d).toHaveLength(30);
    expect(snap.daily_revenue_30d[29]).toEqual({
      date_key: '2026-12-01',
      label: '01 Dec',
      revenue_inr: 750.5,
    });
    expect(snap.daily_revenue_30d[28]).toEqual({
      date_key: '2026-11-30',
      label: '30 Nov',
      revenue_inr: 1000.1,
    });
    // Zero-filled earlier days
    expect(snap.daily_revenue_30d[0]?.revenue_inr).toBe(0);
  });

  it('excludes archived items from totals, charts, and low-stock counts (DR-02)', () => {
    const lenses: LensRecord[] = [
      {
        sku_code: 'LNS-ARC-001',
        variety: 'ARC',
        spec_index: '1.56',
        unit_price: 800,
        stock_qty: 2,
        min_alert: 5,
        status: 'ACTIVE',
        updated_at: '2026-12-20T10:00:00+05:30',
      },
      {
        sku_code: 'LNS-OLD-001',
        variety: 'Legacy',
        spec_index: '1.50',
        unit_price: 400,
        stock_qty: 1,
        min_alert: 10,
        status: 'ARCHIVED',
        updated_at: '2026-12-20T10:00:00+05:30',
      },
    ];
    const frameTypes: FrameTypeRecord[] = [
      {
        type_id: 'FTYPE-001',
        type_name: 'Acetate',
        created_by: 'owner',
        created_at: '2026-12-20T10:00:00+05:30',
      },
    ];
    const frames: FrameRecord[] = [
      {
        sku_code: 'FRM-001',
        type_id: 'FTYPE-001',
        model_name: 'A1',
        color_size: 'Black',
        unit_price: 1500,
        stock_qty: 0,
        min_alert: 3,
        status: 'ACTIVE',
        updated_at: '2026-12-20T10:00:00+05:30',
      },
      {
        sku_code: 'FRM-OLD',
        type_id: 'FTYPE-001',
        model_name: 'Old',
        color_size: '',
        unit_price: 900,
        stock_qty: 10,
        min_alert: 2,
        status: 'ARCHIVED',
        updated_at: '2026-12-20T10:00:00+05:30',
      },
    ];

    const snap = buildDashboardSnapshot({ lenses, frameTypes, frames, invoices: [] });

    expect(snap.kpis.total_lens_units).toBe(2);
    expect(snap.kpis.total_frame_units).toBe(0);
    expect(snap.kpis.low_stock_count).toBe(2);
    expect(snap.low_stock_items.map((i) => i.sku_code)).toEqual(['FRM-001', 'LNS-ARC-001']);
    expect(snap.stock_by_group.lenses).toEqual([{ label: 'ARC', category: 'LENS', units: 2 }]);
    expect(snap.stock_by_group.frames).toEqual([{ label: 'Acetate', category: 'FRAME', units: 0 }]);
  });

  it('handles empty Invoices sheet cleanly with 30 zero-revenue days', () => {
    const snap = buildDashboardSnapshot({ lenses: [], frameTypes: [], frames: [], invoices: [] });
    expect(snap.kpis.today_sales_inr).toBe(0);
    expect(snap.kpis.month_sales_inr).toBe(0);
    expect(snap.daily_revenue_30d).toHaveLength(30);
    expect(snap.daily_revenue_30d.every((d) => d.revenue_inr === 0)).toBe(true);
    expect(snap.skipped_invoice_rows).toBe(0);
  });

  it('skips malformed invoice rows and logs a warning without PII', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const now = new Date('2026-12-20T10:00:00+05:30');
    const snap = buildDashboardSnapshot({
      lenses: [],
      frameTypes: [],
      frames: [],
      invoices: [
        makeInvoice('not-a-date', 1000, 'INV-BAD-1'),
        makeInvoice('2026-12-20T09:00:00+05:30', -50, 'INV-BAD-2'),
        makeInvoice('2026-12-20T09:00:00+05:30', Number.NaN, 'INV-BAD-3'),
        makeInvoice('2026-12-20T09:30:00+05:30', 1200, 'INV-OK-1'),
      ],
      now,
    });

    expect(snap.skipped_invoice_rows).toBe(3);
    expect(snap.kpis.today_sales_inr).toBe(1200);
    expect(warnSpy).toHaveBeenCalledTimes(3);
    for (const call of warnSpy.mock.calls) {
      expect(String(call[0])).not.toContain('9876543210');
      expect(String(call[0])).not.toContain('Test Customer');
    }
    warnSpy.mockRestore();
  });
});

describe('/api/dashboard route, single batchGet, and cache invalidation (NFR-PERF-02, 04)', () => {
  beforeAll(async () => {
    process.env.SESSION_SECRET = 'test-dashboard-secret-at-least-thirty-two-bytes-xyz';
    adminToken = await signSessionToken({
      user_id: 'USR-002',
      username: 'staff',
      role: 'ADMIN',
    });
  });

  beforeEach(() => {
    mockUsers.length = 0;
    mockLenses.length = 0;
    mockFrameTypes.length = 0;
    mockFrames.length = 0;
    mockInvoices.length = 0;
    mockLogs.length = 0;
    readDashboardBundleSpy.mockClear();
    invalidateActiveUserCache();
    invalidateDashboardCache();

    mockUsers.push({
      user_id: 'USR-002',
      username: 'staff',
      password_hash: 'hash',
      role: 'ADMIN',
      status: 'ACTIVE',
    });
    mockLenses.push({
      sku_code: 'LNS-ARC-001',
      variety: 'ARC',
      spec_index: '1.56',
      unit_price: 800,
      stock_qty: 2,
      min_alert: 5,
      status: 'ACTIVE',
      updated_at: '2026-12-20T10:00:00+05:30',
    });
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await dashboardGet(makeRequest('/api/dashboard'));
    expect(res.status).toBe(401);
  });

  it('uses a single batchGet, caches for <=30s, and invalidates after restock', async () => {
    // 1. Cold fetch -> exactly 1 batchGet call
    const r1 = await dashboardGet(makeRequest('/api/dashboard', { token: adminToken }));
    expect(r1.status).toBe(200);
    const b1 = (await r1.json()) as {
      cached: boolean;
      kpis: { total_lens_units: number; low_stock_count: number };
    };
    expect(b1.cached).toBe(false);
    expect(b1.kpis.total_lens_units).toBe(2);
    expect(b1.kpis.low_stock_count).toBe(1);
    expect(readDashboardBundleSpy).toHaveBeenCalledTimes(1);

    // 2. Immediate second fetch -> served from cache (still 1 batchGet call!)
    const r2 = await dashboardGet(makeRequest('/api/dashboard', { token: adminToken }));
    const b2 = (await r2.json()) as { cached: boolean };
    expect(b2.cached).toBe(true);
    expect(readDashboardBundleSpy).toHaveBeenCalledTimes(1);

    // 3. Restock invalidates cache automatically
    const restockRes = await lensStockPatch(
      makeRequest('/api/lenses/LNS-ARC-001/stock', {
        method: 'PATCH',
        token: adminToken,
        body: { mode: 'RESTOCK', qty: 10 },
      }),
      { params: Promise.resolve({ sku: 'LNS-ARC-001' }) },
    );
    expect(restockRes.status).toBe(200);

    // 4. Next dashboard fetch misses cache and reflects new stock (12 units, 0 low-stock)
    const r3 = await dashboardGet(makeRequest('/api/dashboard', { token: adminToken }));
    const b3 = (await r3.json()) as {
      cached: boolean;
      kpis: { total_lens_units: number; low_stock_count: number };
    };
    expect(b3.cached).toBe(false);
    expect(b3.kpis.total_lens_units).toBe(12);
    expect(b3.kpis.low_stock_count).toBe(0);
    expect(readDashboardBundleSpy).toHaveBeenCalledTimes(2);
  });

  it('bypasses cache when ?refresh=true is passed', async () => {
    await dashboardGet(makeRequest('/api/dashboard', { token: adminToken }));
    expect(readDashboardBundleSpy).toHaveBeenCalledTimes(1);

    const refreshed = await dashboardGet(
      makeRequest('/api/dashboard?refresh=true', { token: adminToken }),
    );
    expect(((await refreshed.json()) as { cached: boolean }).cached).toBe(false);
    expect(readDashboardBundleSpy).toHaveBeenCalledTimes(2);
  });
});
