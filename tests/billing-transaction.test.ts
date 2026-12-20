import { NextRequest } from 'next/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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

let liveStockOverride: number[] | null = null;
let appendInvoiceImpl: ((inv: InvoiceRecord) => Promise<void>) | null = null;
let appendStockLogsImpl: ((logs: StockLogRecord[]) => Promise<void>) | null = null;
let listInvoicesHook: (() => InvoiceRecord[]) | null = null;

const batchUpdateStockCellsSpy = vi.fn(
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
      } else if (u.category === 'FRAME' && mockFrames[idx]) {
        mockFrames[idx] = { ...mockFrames[idx]!, stock_qty: u.stockQty, updated_at: u.updatedAt };
      }
    }
  },
);

vi.mock('@/lib/sheets', () => ({
  listUsers: vi.fn(async () => mockUsers.map((data, idx) => ({ rowNumber: idx + 2, data }))),
  readCatalogBundle: vi.fn(async () => ({
    lenses: mockLenses.map((data, idx) => ({ rowNumber: idx + 2, data })),
    frameTypes: mockFrameTypes.map((data, idx) => ({ rowNumber: idx + 2, data })),
    frames: mockFrames.map((data, idx) => ({ rowNumber: idx + 2, data })),
  })),
  readDashboardBundle: vi.fn(async () => ({
    lenses: mockLenses.map((data, idx) => ({ rowNumber: idx + 2, data })),
    frameTypes: mockFrameTypes.map((data, idx) => ({ rowNumber: idx + 2, data })),
    frames: mockFrames.map((data, idx) => ({ rowNumber: idx + 2, data })),
    invoices: mockInvoices.map((data, idx) => ({ rowNumber: idx + 2, data })),
  })),
  readBillingBundle: vi.fn(async () => ({
    lenses: mockLenses.map((data, idx) => ({ rowNumber: idx + 2, data })),
    frameTypes: mockFrameTypes.map((data, idx) => ({ rowNumber: idx + 2, data })),
    frames: mockFrames.map((data, idx) => ({ rowNumber: idx + 2, data })),
    invoices: mockInvoices.map((data, idx) => ({ rowNumber: idx + 2, data })),
  })),
  readStockQuantities: vi.fn(
    async (targets: ReadonlyArray<{ category: 'LENS' | 'FRAME'; rowNumber: number }>) => {
      if (liveStockOverride) {
        const copy = [...liveStockOverride];
        liveStockOverride = null;
        return copy;
      }
      return targets.map((t) => {
        const idx = t.rowNumber - 2;
        return t.category === 'LENS'
          ? (mockLenses[idx]?.stock_qty ?? 0)
          : (mockFrames[idx]?.stock_qty ?? 0);
      });
    },
  ),
  batchUpdateStockCells: (
    updates: ReadonlyArray<{
      category: 'LENS' | 'FRAME';
      rowNumber: number;
      stockQty: number;
      updatedAt: string;
    }>,
  ) => batchUpdateStockCellsSpy(updates),
  listInvoices: vi.fn(async () => {
    const src = listInvoicesHook ? listInvoicesHook() : mockInvoices;
    return src.map((data, idx) => ({ rowNumber: idx + 2, data }));
  }),
  appendInvoice: vi.fn(async (inv: InvoiceRecord) => {
    if (appendInvoiceImpl) {
      await appendInvoiceImpl(inv);
      return;
    }
    mockInvoices.push({ ...inv });
  }),
  appendStockLogs: vi.fn(async (logs: StockLogRecord[]) => {
    if (appendStockLogsImpl) {
      await appendStockLogsImpl(logs);
      return;
    }
    mockLogs.push(...logs);
  }),
}));

import { GET as lookupGet } from '@/app/api/catalog/lookup/route';
import { POST as invoicesPost } from '@/app/api/invoices/route';
import { SESSION_COOKIE_NAME, invalidateActiveUserCache, signSessionToken } from '@/lib/auth';
import { invalidateDashboardCache } from '@/lib/dashboard-cache';
import { getDefaultPdfPublisher, type PdfPublisher } from '@/lib/pdf-publisher';
import { finalizeInvoice } from '@/services/billing.service';
import { getDashboardSnapshot } from '@/services/dashboard.service';

const ORIGIN = 'http://localhost:3000';
let staffToken = '';

function makePublisher() {
  const uploaded: string[] = [];
  const deleted: string[] = [];
  const publisher: PdfPublisher = {
    generate: vi.fn(async (inv) => new TextEncoder().encode(`PDF:${inv.invoice_no}`)),
    upload: vi.fn(async (_bytes, invoiceNo) => {
      const url = `https://blob.test/invoices/${invoiceNo}-tok.pdf`;
      uploaded.push(url);
      return url;
    }),
    delete: vi.fn(async (url) => {
      deleted.push(url);
    }),
  };
  return { publisher, uploaded, deleted };
}

function makeRequest(path: string, body?: unknown): NextRequest {
  const headers = new Headers();
  headers.set('host', 'localhost:3000');
  headers.set('origin', ORIGIN);
  headers.set('cookie', `${SESSION_COOKIE_NAME}=${staffToken}`);
  if (body !== undefined) {
    headers.set('content-type', 'application/json');
  }
  return new NextRequest(`${ORIGIN}${path}`, {
    method: body !== undefined ? 'POST' : 'GET',
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe('Billing Section 7 transaction (FR-BILL, AC-03, AC-06, AC-07, AC-09)', () => {
  const prevAppEnv = process.env.APP_ENV;

  beforeAll(async () => {
    process.env.SESSION_SECRET = 'test-billing-secret-at-least-thirty-two-bytes-12345';
    staffToken = await signSessionToken({
      user_id: 'USR-002',
      username: 'staff',
      role: 'ADMIN',
    });
  });

  beforeEach(() => {
    process.env.APP_ENV = 'development';
    mockUsers.length = 0;
    mockLenses.length = 0;
    mockFrameTypes.length = 0;
    mockFrames.length = 0;
    mockInvoices.length = 0;
    mockLogs.length = 0;
    liveStockOverride = null;
    appendInvoiceImpl = null;
    appendStockLogsImpl = null;
    listInvoicesHook = null;
    batchUpdateStockCellsSpy.mockClear();
    invalidateActiveUserCache();
    invalidateDashboardCache();

    mockUsers.push({
      user_id: 'USR-002',
      username: 'staff',
      password_hash: 'h',
      role: 'ADMIN',
      status: 'ACTIVE',
    });
    mockLenses.push(
      {
        sku_code: 'LNS-ARC-001',
        variety: 'ARC',
        spec_index: '1.56',
        unit_price: 800,
        stock_qty: 5,
        min_alert: 2,
        status: 'ACTIVE',
        updated_at: '2026-12-20T09:00:00+05:30',
      },
      {
        sku_code: 'LNS-ARCH-001',
        variety: 'Old',
        spec_index: '1.50',
        unit_price: 500,
        stock_qty: 5,
        min_alert: 2,
        status: 'ARCHIVED',
        updated_at: '2026-12-20T09:00:00+05:30',
      },
    );
    mockFrameTypes.push({
      type_id: 'FTYPE-001',
      type_name: 'Acetate',
      created_by: 'owner',
      created_at: '2026-12-20T09:00:00+05:30',
    });
    mockFrames.push({
      sku_code: 'FRM-ACE-104',
      type_id: 'FTYPE-001',
      model_name: 'Classic',
      color_size: 'Black',
      unit_price: 1700,
      stock_qty: 4,
      min_alert: 2,
      status: 'ACTIVE',
      updated_at: '2026-12-20T09:00:00+05:30',
    });
  });

  afterEach(() => {
    process.env.APP_ENV = prevAppEnv;
  });

  it('AC-03: bills 1 lens + 1 frame atomically, logs 2 SALE rows, updates dashboard, zero GST', async () => {
    const { publisher } = makePublisher();
    const now = new Date('2026-12-20T14:00:00+05:30');

    const result = await finalizeInvoice(
      {
        customer_name: 'Meera Shah',
        customer_phone: '9876543210',
        customer_email: 'meera@example.com',
        discount: 500,
        items: [
          { sku_code: 'LNS-ARC-001', qty: 1 },
          { sku_code: 'FRM-ACE-104', qty: 1 },
        ],
      },
      'staff',
      { publisher, now },
    );

    expect(result.invoice.invoice_no).toBe('INV-202612-0001');
    expect(result.invoice.subtotal).toBe(2500);
    expect(result.invoice.discount).toBe(500);
    expect(result.invoice.grand_total).toBe(2000);
    expect(result.stock_log_warning).toBe(false);

    // No GST fields anywhere on invoice output
    const serialized = JSON.stringify(result).toLowerCase();
    expect(serialized).not.toContain('gst');
    expect(serialized).not.toContain('cgst');
    expect(serialized).not.toContain('sgst');
    expect(serialized).not.toContain('igst');

    // Stock deducted by 1 each in ONE atomic batchUpdate
    expect(batchUpdateStockCellsSpy).toHaveBeenCalledTimes(1);
    expect(mockLenses[0]?.stock_qty).toBe(4);
    expect(mockFrames[0]?.stock_qty).toBe(3);

    // Two SALE rows in Stock_Logs with reference_id = invoice_no
    expect(mockLogs).toHaveLength(2);
    expect(mockLogs.every((l) => l.reason === 'SALE' && l.delta_qty === -1)).toBe(true);
    expect(mockLogs.every((l) => l.reference_id === 'INV-202612-0001')).toBe(true);

    // Dashboard Today's Sales increases by 2000
    const { snapshot } = await getDashboardSnapshot({ now });
    expect(snapshot.kpis.today_sales_inr).toBe(2000);
  });

  it('AC-06: blocks oversell and aborts with 409 when stock changes before write', async () => {
    const { publisher, deleted } = makePublisher();

    // More than available stock
    await expect(
      finalizeInvoice(
        {
          customer_name: 'A',
          customer_phone: '9876543210',
          customer_email: '',
          discount: 0,
          items: [{ sku_code: 'LNS-ARC-001', qty: 9 }],
        },
        'staff',
        { publisher },
      ),
    ).rejects.toMatchObject({ status: 409 });

    // Stock dropped between Step 1 read (5) and Step 5 pre-write re-read (0)
    liveStockOverride = [0];
    await expect(
      finalizeInvoice(
        {
          customer_name: 'A',
          customer_phone: '9876543210',
          customer_email: '',
          discount: 0,
          items: [{ sku_code: 'LNS-ARC-001', qty: 2 }],
        },
        'staff',
        { publisher },
      ),
    ).rejects.toMatchObject({ status: 409 });

    expect(mockInvoices).toHaveLength(0);
    expect(mockLenses[0]?.stock_qty).toBe(5);
    expect(deleted).toHaveLength(1);
    expect(batchUpdateStockCellsSpy).not.toHaveBeenCalled();
  });

  it('AC-07: rolls back stock and deletes uploaded blob when invoice append fails', async () => {
    const { publisher, uploaded, deleted } = makePublisher();
    appendInvoiceImpl = async () => {
      throw new Error('Simulated Sheets append failure');
    };

    await expect(
      finalizeInvoice(
        {
          customer_name: 'Rollback Test',
          customer_phone: '9876543210',
          customer_email: '',
          discount: 0,
          items: [{ sku_code: 'LNS-ARC-001', qty: 2 }],
        },
        'staff',
        { publisher },
      ),
    ).rejects.toThrow('Simulated Sheets append failure');

    expect(mockInvoices).toHaveLength(0);
    expect(mockLenses[0]?.stock_qty).toBe(5);
    expect(deleted).toEqual(uploaded);
    // Deduct + compensating restore
    expect(batchUpdateStockCellsSpy).toHaveBeenCalledTimes(2);
  });

  it('FR-BILL-06: rejects tampered expected_unit_price with 409 price_changes', async () => {
    const { publisher } = makePublisher();
    await expect(
      finalizeInvoice(
        {
          customer_name: 'Tamper',
          customer_phone: '9876543210',
          customer_email: '',
          discount: 0,
          items: [{ sku_code: 'LNS-ARC-001', qty: 1, expected_unit_price: 1 }],
        },
        'staff',
        { publisher },
      ),
    ).rejects.toMatchObject({
      status: 409,
      details: {
        price_changes: [
          {
            sku_code: 'LNS-ARC-001',
            expected_unit_price: 1,
            current_unit_price: 800,
          },
        ],
      },
    });
    expect(mockInvoices).toHaveLength(0);
  });

  it('retries duplicate invoice_no collision, regenerates PDF, and deletes superseded blob', async () => {
    const { publisher, deleted } = makePublisher();
    const now = new Date('2026-12-20T14:00:00+05:30');
    let callCount = 0;

    listInvoicesHook = () => {
      callCount += 1;
      if (callCount === 1) {
        // Another terminal grabbed INV-202612-0001 just before our append
        return [
          {
            invoice_no: 'INV-202612-0001',
            date_time: '2026-12-20T13:59:59+05:30',
            customer_name: 'Other',
            customer_phone: '9876543211',
            customer_email: '',
            items_json: '[]',
            subtotal: 100,
            discount: 0,
            grand_total: 100,
            billed_by: 'owner',
            pdf_url: 'https://blob.test/other.pdf',
          },
        ];
      }
      return [
        {
          invoice_no: 'INV-202612-0001',
          date_time: '2026-12-20T13:59:59+05:30',
          customer_name: 'Other',
          customer_phone: '9876543211',
          customer_email: '',
          items_json: '[]',
          subtotal: 100,
          discount: 0,
          grand_total: 100,
          billed_by: 'owner',
          pdf_url: 'https://blob.test/other.pdf',
        },
      ];
    };

    const result = await finalizeInvoice(
      {
        customer_name: 'Retry User',
        customer_phone: '9876543210',
        customer_email: '',
        discount: 0,
        items: [{ sku_code: 'LNS-ARC-001', qty: 1 }],
      },
      'staff',
      { publisher, now },
    );

    expect(result.invoice.invoice_no).toBe('INV-202612-0002');
    expect(deleted).toEqual(['https://blob.test/invoices/INV-202612-0001-tok.pdf']);
    expect(mockInvoices).toHaveLength(1);
    expect(mockInvoices[0]?.invoice_no).toBe('INV-202612-0002');
  });

  it('keeps invoice and logs non-PII reconciliation warning when Stock_Logs fails', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { publisher } = makePublisher();
    appendStockLogsImpl = async () => {
      throw new Error('Stock_Logs unavailable');
    };

    const result = await finalizeInvoice(
      {
        customer_name: 'Private Person',
        customer_phone: '9876501234',
        customer_email: 'private@example.com',
        discount: 0,
        items: [{ sku_code: 'LNS-ARC-001', qty: 1 }],
      },
      'staff',
      { publisher },
    );

    expect(result.stock_log_warning).toBe(true);
    expect(mockInvoices).toHaveLength(1);
    expect(mockLenses[0]?.stock_qty).toBe(4);
    const logged = errSpy.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(logged).toContain('STOCK_LOG_RECONCILIATION_REQUIRED');
    expect(logged).not.toContain('Private Person');
    expect(logged).not.toContain('9876501234');
    errSpy.mockRestore();
  });

  it('rejects archived SKU on both lookup API and invoice POST', async () => {
    const lookupRes = await lookupGet(makeRequest('/api/catalog/lookup?sku=LNS-ARCH-001'));
    expect(lookupRes.status).toBe(404);

    const postRes = await invoicesPost(
      makeRequest('/api/invoices', {
        customer_name: 'Test',
        customer_phone: '9876543210',
        items: [{ sku_code: 'LNS-ARCH-001', qty: 1 }],
      }),
    );
    expect(postRes.status).toBe(409);
  });

  it('AC-09: rejects negative/fractional qty via API route and discount > subtotal', async () => {
    const negRes = await invoicesPost(
      makeRequest('/api/invoices', {
        customer_name: '=HACK',
        customer_phone: '9876543210',
        items: [{ sku_code: 'LNS-ARC-001', qty: -2 }],
      }),
    );
    expect(negRes.status).toBe(400);

    const fracRes = await invoicesPost(
      makeRequest('/api/invoices', {
        customer_name: '=HACK',
        customer_phone: '9876543210',
        items: [{ sku_code: 'LNS-ARC-001', qty: 1.5 }],
      }),
    );
    expect(fracRes.status).toBe(400);

    const discRes = await invoicesPost(
      makeRequest('/api/invoices', {
        customer_name: 'Big Discount',
        customer_phone: '9876543210',
        items: [{ sku_code: 'LNS-ARC-001', qty: 1 }],
        discount: 9999,
      }),
    );
    expect(discRes.status).toBe(400);
  });

  it('refuses placeholder PdfPublisher when APP_ENV=production with 503', async () => {
    process.env.APP_ENV = 'production';
    expect(() => getDefaultPdfPublisher()).toThrow(/production/i);

    const res = await invoicesPost(
      makeRequest('/api/invoices', {
        customer_name: 'Prod Test',
        customer_phone: '9876543210',
        items: [{ sku_code: 'LNS-ARC-001', qty: 1 }],
      }),
    );
    expect(res.status).toBe(503);
    expect(mockInvoices).toHaveLength(0);
  });
});
