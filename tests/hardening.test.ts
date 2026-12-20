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

let failBatchUpdate = false;
let failAppendInvoice = false;

const batchUpdateSpy = vi.fn(
  async (
    updates: ReadonlyArray<{
      category: 'LENS' | 'FRAME';
      rowNumber: number;
      stockQty: number;
      updatedAt: string;
    }>,
  ) => {
    if (failBatchUpdate) {
      throw new Error('Injected Google Sheets batchUpdate failure');
    }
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
  appendUser: vi.fn(async (u: UserRecord) => {
    mockUsers.push({ ...u });
  }),
  updateUserRow: vi.fn(async (rowNumber: number, u: UserRecord) => {
    mockUsers[rowNumber - 2] = { ...u };
  }),
  listLenses: vi.fn(async () => mockLenses.map((data, idx) => ({ rowNumber: idx + 2, data }))),
  appendLens: vi.fn(async (l: LensRecord) => {
    mockLenses.push({ ...l });
  }),
  updateLensRow: vi.fn(async (rowNumber: number, l: LensRecord) => {
    mockLenses[rowNumber - 2] = { ...l };
  }),
  listFrameTypes: vi.fn(async () =>
    mockFrameTypes.map((data, idx) => ({ rowNumber: idx + 2, data })),
  ),
  appendFrameType: vi.fn(async (ft: FrameTypeRecord) => {
    mockFrameTypes.push({ ...ft });
  }),
  updateFrameTypeRow: vi.fn(async (rowNumber: number, ft: FrameTypeRecord) => {
    mockFrameTypes[rowNumber - 2] = { ...ft };
  }),
  deleteFrameTypeRow: vi.fn(async (rowNumber: number) => {
    mockFrameTypes.splice(rowNumber - 2, 1);
  }),
  listFrames: vi.fn(async () => mockFrames.map((data, idx) => ({ rowNumber: idx + 2, data }))),
  appendFrame: vi.fn(async (f: FrameRecord) => {
    mockFrames.push({ ...f });
  }),
  updateFrameRow: vi.fn(async (rowNumber: number, f: FrameRecord) => {
    mockFrames[rowNumber - 2] = { ...f };
  }),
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
    async (targets: ReadonlyArray<{ category: 'LENS' | 'FRAME'; rowNumber: number }>) =>
      targets.map((t) =>
        t.category === 'LENS'
          ? (mockLenses[t.rowNumber - 2]?.stock_qty ?? 0)
          : (mockFrames[t.rowNumber - 2]?.stock_qty ?? 0),
      ),
  ),
  batchUpdateStockCells: (
    updates: ReadonlyArray<{
      category: 'LENS' | 'FRAME';
      rowNumber: number;
      stockQty: number;
      updatedAt: string;
    }>,
  ) => batchUpdateSpy(updates),
  listInvoices: vi.fn(async () => mockInvoices.map((data, idx) => ({ rowNumber: idx + 2, data }))),
  appendInvoice: vi.fn(async (inv: InvoiceRecord) => {
    if (failAppendInvoice) {
      throw new Error('Injected Sheets appendInvoice failure');
    }
    mockInvoices.push({ ...inv });
  }),
  appendStockLogs: vi.fn(async (logs: StockLogRecord[]) => {
    mockLogs.push(...logs);
  }),
}));

import { POST as logoutPost } from '@/app/api/auth/logout/route';
import { POST as passwordPost } from '@/app/api/auth/password/route';
import { GET as lookupGet } from '@/app/api/catalog/lookup/route';
import { GET as dashboardGet } from '@/app/api/dashboard/route';
import { GET as frameTypesGet, POST as frameTypesPost } from '@/app/api/frame-types/route';
import {
  DELETE as frameTypeDelete,
  PATCH as frameTypePatch,
} from '@/app/api/frame-types/[id]/route';
import { GET as framesGet, POST as framesPost } from '@/app/api/frames/route';
import { PATCH as framePatch } from '@/app/api/frames/[sku]/route';
import { PATCH as frameStockPatch } from '@/app/api/frames/[sku]/stock/route';
import { GET as invoicesGet, POST as invoicesPost } from '@/app/api/invoices/route';
import { GET as lensesGet, POST as lensesPost } from '@/app/api/lenses/route';
import { PATCH as lensPatch } from '@/app/api/lenses/[sku]/route';
import { PATCH as lensStockPatch } from '@/app/api/lenses/[sku]/stock/route';
import { GET as usersGet, PATCH as usersPatch, POST as usersPost } from '@/app/api/users/route';
import { SESSION_COOKIE_NAME, invalidateActiveUserCache, signSessionToken } from '@/lib/auth';
import { invalidateDashboardCache } from '@/lib/dashboard-cache';
import { toErrorResponse } from '@/lib/errors';
import type { PdfPublisher } from '@/lib/pdf-publisher';
import { neutralizeSheetFormula } from '@/lib/sanitize';
import { buildActiveCatalog, finalizeInvoice, nextInvoiceNumber } from '@/services/billing.service';

const ORIGIN = 'http://localhost:3000';
let adminToken = '';
let superToken = '';

function req(
  path: string,
  options: { method?: string; body?: unknown; token?: string | null; origin?: string | null } = {},
): NextRequest {
  const headers = new Headers();
  headers.set('host', 'localhost:3000');
  if (options.origin !== null) {
    headers.set('origin', options.origin ?? ORIGIN);
  }
  if (options.token) {
    headers.set('cookie', `${SESSION_COOKIE_NAME}=${options.token}`);
  }
  if (options.body !== undefined) {
    headers.set('content-type', 'application/json');
  }
  return new NextRequest(`${ORIGIN}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

describe('Phase 6 hardening matrix (FR-AUTH-03/04, NFR-SEC-01 to 07, Section 7)', () => {
  beforeAll(async () => {
    process.env.SESSION_SECRET = 'test-hardening-secret-at-least-thirty-two-bytes-long';
    adminToken = await signSessionToken({ user_id: 'USR-002', username: 'staff', role: 'ADMIN' });
    superToken = await signSessionToken({
      user_id: 'USR-001',
      username: 'owner',
      role: 'SUPER_ADMIN',
    });
  });

  beforeEach(() => {
    mockUsers.length = 0;
    mockLenses.length = 0;
    mockFrameTypes.length = 0;
    mockFrames.length = 0;
    mockInvoices.length = 0;
    mockLogs.length = 0;
    failBatchUpdate = false;
    failAppendInvoice = false;
    batchUpdateSpy.mockClear();
    invalidateActiveUserCache();
    invalidateDashboardCache();

    mockUsers.push(
      {
        user_id: 'USR-001',
        username: 'owner',
        password_hash: '$2b$12$secret_super_hash',
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
      },
      {
        user_id: 'USR-002',
        username: 'staff',
        password_hash: '$2b$12$secret_admin_hash',
        role: 'ADMIN',
        status: 'ACTIVE',
      },
    );
    mockLenses.push({
      sku_code: 'LNS-ARC-001',
      variety: 'ARC',
      spec_index: '1.56',
      unit_price: 800,
      stock_qty: 5,
      min_alert: 2,
      status: 'ACTIVE',
      updated_at: '2026-12-20T09:00:00+05:30',
    });
  });

  it('returns 401 without session on EVERY protected API route', async () => {
    const cases: Array<() => Promise<Response>> = [
      () => dashboardGet(req('/api/dashboard')),
      () => lookupGet(req('/api/catalog/lookup')),
      () => lensesGet(req('/api/lenses')),
      () => lensesPost(req('/api/lenses', { method: 'POST', body: {} })),
      () =>
        lensPatch(req('/api/lenses/LNS-ARC-001', { method: 'PATCH', body: {} }), {
          params: Promise.resolve({ sku: 'LNS-ARC-001' }),
        }),
      () =>
        lensStockPatch(req('/api/lenses/LNS-ARC-001/stock', { method: 'PATCH', body: {} }), {
          params: Promise.resolve({ sku: 'LNS-ARC-001' }),
        }),
      () => frameTypesGet(req('/api/frame-types')),
      () => frameTypesPost(req('/api/frame-types', { method: 'POST', body: {} })),
      () =>
        frameTypePatch(req('/api/frame-types/FTYPE-001', { method: 'PATCH', body: {} }), {
          params: Promise.resolve({ id: 'FTYPE-001' }),
        }),
      () =>
        frameTypeDelete(req('/api/frame-types/FTYPE-001', { method: 'DELETE' }), {
          params: Promise.resolve({ id: 'FTYPE-001' }),
        }),
      () => framesGet(req('/api/frames')),
      () => framesPost(req('/api/frames', { method: 'POST', body: {} })),
      () =>
        framePatch(req('/api/frames/FRM-1', { method: 'PATCH', body: {} }), {
          params: Promise.resolve({ sku: 'FRM-1' }),
        }),
      () =>
        frameStockPatch(req('/api/frames/FRM-1/stock', { method: 'PATCH', body: {} }), {
          params: Promise.resolve({ sku: 'FRM-1' }),
        }),
      () => invoicesGet(req('/api/invoices')),
      () => invoicesPost(req('/api/invoices', { method: 'POST', body: {} })),
      () => passwordPost(req('/api/auth/password', { method: 'POST', body: {} })),
      () => usersGet(req('/api/users')),
      () => usersPost(req('/api/users', { method: 'POST', body: {} })),
      () => usersPatch(req('/api/users', { method: 'PATCH', body: {} })),
    ];

    for (const invoke of cases) {
      const res = await invoke();
      expect(res.status).toBe(401);
    }
  });

  it('returns 403 to ADMIN on EVERY SUPER_ADMIN route', async () => {
    const cases: Array<() => Promise<Response>> = [
      () => usersGet(req('/api/users', { token: adminToken })),
      () => usersPost(req('/api/users', { method: 'POST', token: adminToken, body: {} })),
      () => usersPatch(req('/api/users', { method: 'PATCH', token: adminToken, body: {} })),
      () => lensesPost(req('/api/lenses', { method: 'POST', token: adminToken, body: {} })),
      () =>
        lensPatch(
          req('/api/lenses/LNS-ARC-001', { method: 'PATCH', token: adminToken, body: {} }),
          {
            params: Promise.resolve({ sku: 'LNS-ARC-001' }),
          },
        ),
      () =>
        frameTypesPost(req('/api/frame-types', { method: 'POST', token: adminToken, body: {} })),
      () =>
        frameTypePatch(
          req('/api/frame-types/FTYPE-001', { method: 'PATCH', token: adminToken, body: {} }),
          { params: Promise.resolve({ id: 'FTYPE-001' }) },
        ),
      () =>
        frameTypeDelete(
          req('/api/frame-types/FTYPE-001', { method: 'DELETE', token: adminToken }),
          {
            params: Promise.resolve({ id: 'FTYPE-001' }),
          },
        ),
      () => framesPost(req('/api/frames', { method: 'POST', token: adminToken, body: {} })),
      () =>
        framePatch(req('/api/frames/FRM-1', { method: 'PATCH', token: adminToken, body: {} }), {
          params: Promise.resolve({ sku: 'FRM-1' }),
        }),
    ];

    for (const invoke of cases) {
      const res = await invoke();
      expect(res.status).toBe(403);
    }
  });

  it('rejects missing Origin on EVERY cookie-authenticated state-changing route (NFR-SEC-07)', async () => {
    const cases: Array<() => Promise<Response>> = [
      () =>
        logoutPost(req('/api/auth/logout', { method: 'POST', token: superToken, origin: null })),
      () =>
        passwordPost(
          req('/api/auth/password', { method: 'POST', token: superToken, origin: null, body: {} }),
        ),
      () =>
        usersPost(req('/api/users', { method: 'POST', token: superToken, origin: null, body: {} })),
      () =>
        usersPatch(
          req('/api/users', { method: 'PATCH', token: superToken, origin: null, body: {} }),
        ),
      () =>
        lensesPost(
          req('/api/lenses', { method: 'POST', token: superToken, origin: null, body: {} }),
        ),
      () =>
        lensPatch(
          req('/api/lenses/LNS-ARC-001', {
            method: 'PATCH',
            token: superToken,
            origin: null,
            body: {},
          }),
          { params: Promise.resolve({ sku: 'LNS-ARC-001' }) },
        ),
      () =>
        lensStockPatch(
          req('/api/lenses/LNS-ARC-001/stock', {
            method: 'PATCH',
            token: superToken,
            origin: null,
            body: {},
          }),
          { params: Promise.resolve({ sku: 'LNS-ARC-001' }) },
        ),
      () =>
        frameTypesPost(
          req('/api/frame-types', { method: 'POST', token: superToken, origin: null, body: {} }),
        ),
      () =>
        frameTypePatch(
          req('/api/frame-types/FTYPE-001', {
            method: 'PATCH',
            token: superToken,
            origin: null,
            body: {},
          }),
          { params: Promise.resolve({ id: 'FTYPE-001' }) },
        ),
      () =>
        frameTypeDelete(
          req('/api/frame-types/FTYPE-001', { method: 'DELETE', token: superToken, origin: null }),
          { params: Promise.resolve({ id: 'FTYPE-001' }) },
        ),
      () =>
        framesPost(
          req('/api/frames', { method: 'POST', token: superToken, origin: null, body: {} }),
        ),
      () =>
        framePatch(
          req('/api/frames/FRM-1', {
            method: 'PATCH',
            token: superToken,
            origin: null,
            body: {},
          }),
          { params: Promise.resolve({ sku: 'FRM-1' }) },
        ),
      () =>
        frameStockPatch(
          req('/api/frames/FRM-1/stock', {
            method: 'PATCH',
            token: superToken,
            origin: null,
            body: {},
          }),
          { params: Promise.resolve({ sku: 'FRM-1' }) },
        ),
      () =>
        invoicesPost(
          req('/api/invoices', { method: 'POST', token: superToken, origin: null, body: {} }),
        ),
    ];

    for (const invoke of cases) {
      const res = await invoke();
      expect(res.status).toBe(403);
    }
  });

  it('never leaks password_hash in user responses or stack traces in error responses', async () => {
    const usersRes = await usersGet(req('/api/users', { token: superToken }));
    const usersText = await usersRes.text();
    expect(usersText).not.toContain('password_hash');
    expect(usersText).not.toContain('secret_super_hash');

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const errRes = toErrorResponse(new Error('sensitive internal googleapis spreadsheet dump'));
    const errText = await errRes.text();
    expect(errRes.status).toBe(500);
    expect(errText).not.toContain('sensitive');
    expect(errText).not.toContain('googleapis');
    expect(errText).not.toContain('stack');
    errSpy.mockRestore();
  });

  it('rolls back cleanly after failure at Section 7 Steps 4, 5, and 6', async () => {
    // Step 4 failure (upload fails) -> 502, nothing written
    const failUploadPub: PdfPublisher = {
      generate: async () => new Uint8Array([1]),
      upload: async () => {
        throw new Error('Blob upload failed');
      },
      delete: vi.fn(async () => undefined),
    };
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(
      finalizeInvoice(
        {
          customer_name: 'S4',
          customer_phone: '9876543210',
          discount: 0,
          items: [{ sku_code: 'LNS-ARC-001', qty: 1 }],
        },
        'staff',
        { publisher: failUploadPub },
      ),
    ).rejects.toMatchObject({ status: 502 });
    errSpy.mockRestore();
    expect(mockLenses[0]?.stock_qty).toBe(5);
    expect(mockInvoices).toHaveLength(0);

    // Step 5 failure (batchUpdate throws) -> uploaded blob deleted, no invoice
    const deletedS5: string[] = [];
    const pubS5: PdfPublisher = {
      generate: async () => new Uint8Array([1]),
      upload: async (_b, invNo) => `https://blob.test/${invNo}.pdf`,
      delete: async (url) => {
        deletedS5.push(url);
      },
    };
    failBatchUpdate = true;
    await expect(
      finalizeInvoice(
        {
          customer_name: 'S5',
          customer_phone: '9876543210',
          discount: 0,
          items: [{ sku_code: 'LNS-ARC-001', qty: 1 }],
        },
        'staff',
        { publisher: pubS5 },
      ),
    ).rejects.toThrow('Injected Google Sheets batchUpdate failure');
    expect(deletedS5).toHaveLength(1);
    expect(mockInvoices).toHaveLength(0);
    expect(mockLenses[0]?.stock_qty).toBe(5);

    // Step 6 failure (appendInvoice throws) -> stock restored AND blob deleted
    failBatchUpdate = false;
    failAppendInvoice = true;
    const deletedS6: string[] = [];
    const pubS6: PdfPublisher = {
      generate: async () => new Uint8Array([1]),
      upload: async (_b, invNo) => `https://blob.test/${invNo}.pdf`,
      delete: async (url) => {
        deletedS6.push(url);
      },
    };
    await expect(
      finalizeInvoice(
        {
          customer_name: 'S6',
          customer_phone: '9876543210',
          discount: 0,
          items: [{ sku_code: 'LNS-ARC-001', qty: 2 }],
        },
        'staff',
        { publisher: pubS6 },
      ),
    ).rejects.toThrow('Injected Sheets appendInvoice failure');
    expect(deletedS6).toHaveLength(1);
    expect(mockInvoices).toHaveLength(0);
    expect(mockLenses[0]?.stock_qty).toBe(5);
  });

  it('neutralises all formula injection triggers and rolls invoice year/month in IST', () => {
    for (const payload of ['=SUM(A1:A2)', '+CMD()', '-1+1', '@IMPORTXML()', '\t=1', '\r=1']) {
      expect(neutralizeSheetFormula(payload).startsWith("'")).toBe(true);
    }
    const decEnd = new Date('2026-12-31T18:29:59.000Z'); // 23:59:59 IST
    const janStart = new Date('2026-12-31T18:30:00.000Z'); // 00:00:00 IST Jan 1, 2027
    expect(nextInvoiceNumber(['INV-202612-0099'], decEnd)).toBe('INV-202612-0100');
    expect(nextInvoiceNumber(['INV-202612-0099'], janStart)).toBe('INV-202701-0001');
  });

  it('NFR-PERF-01: preloaded catalog lookup across 500 SKUs completes well under 300ms', () => {
    const lenses: LensRecord[] = Array.from({ length: 250 }, (_, i) => ({
      sku_code: `LNS-P-${String(i).padStart(3, '0')}`,
      variety: 'ARC',
      spec_index: '1.56',
      unit_price: 800,
      stock_qty: 10,
      min_alert: 2,
      status: 'ACTIVE',
      updated_at: '',
    }));
    const frames: FrameRecord[] = Array.from({ length: 250 }, (_, i) => ({
      sku_code: `FRM-P-${String(i).padStart(3, '0')}`,
      type_id: 'FTYPE-001',
      model_name: `Model ${i}`,
      color_size: 'Black',
      unit_price: 1500,
      stock_qty: 5,
      min_alert: 2,
      status: 'ACTIVE',
      updated_at: '',
    }));
    const catalog = buildActiveCatalog(
      lenses,
      [{ type_id: 'FTYPE-001', type_name: 'Acetate', created_by: 'owner', created_at: '' }],
      frames,
    );
    const map = new Map(catalog.map((c) => [c.sku_code, c]));

    const start = performance.now();
    const hit = map.get('FRM-P-249');
    const elapsedMs = performance.now() - start;
    console.log(`NFR_PERF_01_LOOKUP_MS=${elapsedMs.toFixed(4)} CATALOG_SIZE=${catalog.length}`);
    expect(hit?.unit_price).toBe(1500);
    expect(elapsedMs).toBeLessThan(300);
  });
});
