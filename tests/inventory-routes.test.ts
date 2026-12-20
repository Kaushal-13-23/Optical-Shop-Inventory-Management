import { NextRequest } from 'next/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  FrameRecord,
  FrameTypeRecord,
  LensRecord,
  StockLogRecord,
  UserRecord,
} from '@/types/domain';

const mockUsers: UserRecord[] = [];
const mockLenses: LensRecord[] = [];
const mockFrameTypes: FrameTypeRecord[] = [];
const mockFrames: FrameRecord[] = [];
const mockLogs: StockLogRecord[] = [];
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
  listLenses: vi.fn(async () => mockLenses.map((data, idx) => ({ rowNumber: idx + 2, data }))),
  appendLens: vi.fn(async (lens: LensRecord) => {
    mockLenses.push({ ...lens });
  }),
  updateLensRow: vi.fn(async (rowNumber: number, lens: LensRecord) => {
    mockLenses[rowNumber - 2] = { ...lens };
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
  appendFrame: vi.fn(async (frame: FrameRecord) => {
    mockFrames.push({ ...frame });
  }),
  updateFrameRow: vi.fn(async (rowNumber: number, frame: FrameRecord) => {
    mockFrames[rowNumber - 2] = { ...frame };
  }),
  readCatalogBundle: vi.fn(async () => ({
    lenses: mockLenses.map((data, idx) => ({ rowNumber: idx + 2, data })),
    frameTypes: mockFrameTypes.map((data, idx) => ({ rowNumber: idx + 2, data })),
    frames: mockFrames.map((data, idx) => ({ rowNumber: idx + 2, data })),
  })),
  batchUpdateStockCells: (
    updates: ReadonlyArray<{
      category: 'LENS' | 'FRAME';
      rowNumber: number;
      stockQty: number;
      updatedAt: string;
    }>,
  ) => batchUpdateStockCellsSpy(updates),
  appendStockLogs: vi.fn(async (logs: StockLogRecord[]) => {
    mockLogs.push(...logs);
  }),
}));

import { GET as frameTypesGet, POST as frameTypesPost } from '@/app/api/frame-types/route';
import {
  DELETE as frameTypeDelete,
  PATCH as frameTypePatch,
} from '@/app/api/frame-types/[id]/route';
import { GET as framesGet, POST as framesPost } from '@/app/api/frames/route';
import { PATCH as framePatch } from '@/app/api/frames/[sku]/route';
import { PATCH as frameStockPatch } from '@/app/api/frames/[sku]/stock/route';
import { GET as lensesGet, POST as lensesPost } from '@/app/api/lenses/route';
import { PATCH as lensPatch } from '@/app/api/lenses/[sku]/route';
import { PATCH as lensStockPatch } from '@/app/api/lenses/[sku]/stock/route';
import { SESSION_COOKIE_NAME, invalidateActiveUserCache, signSessionToken } from '@/lib/auth';

const ORIGIN = 'http://localhost:3000';
let superToken = '';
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

describe('Inventory API routes (FR-LENS, FR-FRAME, DR-01 to 03, DR-06, AC-01, AC-02)', () => {
  beforeAll(async () => {
    process.env.SESSION_SECRET = 'test-inventory-secret-at-least-thirty-two-bytes-abc';
    superToken = await signSessionToken({
      user_id: 'USR-001',
      username: 'owner',
      role: 'SUPER_ADMIN',
    });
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
    mockLogs.length = 0;
    batchUpdateStockCellsSpy.mockClear();
    invalidateActiveUserCache();

    mockUsers.push(
      {
        user_id: 'USR-001',
        username: 'owner',
        password_hash: 'h1',
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
      },
      {
        user_id: 'USR-002',
        username: 'staff',
        password_hash: 'h2',
        role: 'ADMIN',
        status: 'ACTIVE',
      },
    );

    mockLenses.push({
      sku_code: 'LNS-ARC-001',
      variety: 'ARC',
      spec_index: '1.56',
      unit_price: 800,
      stock_qty: 10,
      min_alert: 5,
      status: 'ACTIVE',
      updated_at: '2026-12-20T10:00:00+05:30',
    });

    mockFrameTypes.push(
      {
        type_id: 'FTYPE-001',
        type_name: 'Full-Rim Acetate',
        created_by: 'owner',
        created_at: '2026-12-20T10:00:00+05:30',
      },
      {
        type_id: 'FTYPE-002',
        type_name: 'Rimless Titanium',
        created_by: 'owner',
        created_at: '2026-12-20T10:00:00+05:30',
      },
    );

    mockFrames.push({
      sku_code: 'FRM-ACE-104',
      type_id: 'FTYPE-001',
      model_name: 'Classic 52',
      color_size: 'Matte Black / 52-18-140',
      unit_price: 1500,
      stock_qty: 3,
      min_alert: 3,
      status: 'ARCHIVED',
      updated_at: '2026-12-20T10:00:00+05:30',
    });
  });

  it('AC-01: Super Admin creates custom lens LNS-AF-160 and it appears in list', async () => {
    const createRes = await lensesPost(
      makeRequest('/api/lenses', {
        method: 'POST',
        token: superToken,
        body: {
          sku_code: 'lns-af-160',
          variety: 'Anti-Fatigue',
          spec_index: '1.60',
          unit_price: 2600,
          stock_qty: 6,
          min_alert: 2,
        },
      }),
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { lens: LensRecord };
    expect(created.lens.sku_code).toBe('LNS-AF-160');
    expect(mockLogs.length).toBe(1);
    expect(mockLogs[0]?.reason).toBe('RESTOCK');
    expect(mockLogs[0]?.delta_qty).toBe(6);

    const listRes = await lensesGet(makeRequest('/api/lenses', { token: adminToken }));
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { lenses: LensRecord[]; varieties: string[] };
    expect(listBody.lenses.some((l) => l.sku_code === 'LNS-AF-160')).toBe(true);
    expect(listBody.varieties).toContain('Anti-Fatigue');
  });

  it('enforces global SKU uniqueness across lenses and frames (DR-01)', async () => {
    const dupLensFromFrame = await lensesPost(
      makeRequest('/api/lenses', {
        method: 'POST',
        token: superToken,
        body: {
          sku_code: 'frm-ace-104',
          variety: 'Blue-Cut',
          spec_index: '1.56',
          unit_price: 900,
        },
      }),
    );
    expect(dupLensFromFrame.status).toBe(409);

    const dupFrameFromLens = await framesPost(
      makeRequest('/api/frames', {
        method: 'POST',
        token: superToken,
        body: {
          sku_code: 'lns-arc-001',
          type_id: 'FTYPE-001',
          model_name: 'Collision Frame',
          unit_price: 1200,
        },
      }),
    );
    expect(dupFrameFromLens.status).toBe(409);
  });

  it('AC-02: ADMIN receives 403 on catalog/type/price routes', async () => {
    expect(
      (
        await frameTypesPost(
          makeRequest('/api/frame-types', {
            method: 'POST',
            token: adminToken,
            body: { type_name: 'Wayfarer' },
          }),
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await frameTypePatch(
          makeRequest('/api/frame-types/FTYPE-001', {
            method: 'PATCH',
            token: adminToken,
            body: { type_name: 'Renamed' },
          }),
          { params: Promise.resolve({ id: 'FTYPE-001' }) },
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await frameTypeDelete(
          makeRequest('/api/frame-types/FTYPE-002', { method: 'DELETE', token: adminToken }),
          { params: Promise.resolve({ id: 'FTYPE-002' }) },
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await framesPost(
          makeRequest('/api/frames', {
            method: 'POST',
            token: adminToken,
            body: {
              sku_code: 'FRM-NEW-001',
              type_id: 'FTYPE-001',
              model_name: 'Unauthorized',
              unit_price: 1000,
            },
          }),
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await framePatch(
          makeRequest('/api/frames/FRM-ACE-104', {
            method: 'PATCH',
            token: adminToken,
            body: { unit_price: 10 },
          }),
          { params: Promise.resolve({ sku: 'FRM-ACE-104' }) },
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await lensesPost(
          makeRequest('/api/lenses', {
            method: 'POST',
            token: adminToken,
            body: { sku_code: 'LNS-X-001', variety: 'ARC', unit_price: 500 },
          }),
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await lensPatch(
          makeRequest('/api/lenses/LNS-ARC-001', {
            method: 'PATCH',
            token: adminToken,
            body: { unit_price: 10 },
          }),
          { params: Promise.resolve({ sku: 'LNS-ARC-001' }) },
        )
      ).status,
    ).toBe(403);
  });

  it('AC-02: ADMIN can update stock on lenses and frames, writing Stock_Logs via batchUpdate', async () => {
    const lensRes = await lensStockPatch(
      makeRequest('/api/lenses/LNS-ARC-001/stock', {
        method: 'PATCH',
        token: adminToken,
        body: { mode: 'RESTOCK', qty: 5 },
      }),
      { params: Promise.resolve({ sku: 'LNS-ARC-001' }) },
    );
    expect(lensRes.status).toBe(200);
    expect(mockLenses[0]?.stock_qty).toBe(15);
    expect(batchUpdateStockCellsSpy).toHaveBeenCalledTimes(1);
    expect(mockLogs[0]?.reason).toBe('RESTOCK');
    expect(mockLogs[0]?.delta_qty).toBe(5);
    expect(mockLogs[0]?.performed_by).toBe('staff');

    const frameRes = await frameStockPatch(
      makeRequest('/api/frames/FRM-ACE-104/stock', {
        method: 'PATCH',
        token: adminToken,
        body: { mode: 'ADJUSTMENT', qty: 8 },
      }),
      { params: Promise.resolve({ sku: 'FRM-ACE-104' }) },
    );
    expect(frameRes.status).toBe(200);
    expect(mockFrames[0]?.stock_qty).toBe(8);
    expect(batchUpdateStockCellsSpy).toHaveBeenCalledTimes(2);
    expect(mockLogs[1]?.reason).toBe('ADJUSTMENT');
    expect(mockLogs[1]?.delta_qty).toBe(5);
  });

  it('handles no-op ADJUSTMENT without writing a zero-delta Stock_Logs row (DR-06)', async () => {
    const res = await lensStockPatch(
      makeRequest('/api/lenses/LNS-ARC-001/stock', {
        method: 'PATCH',
        token: adminToken,
        body: { mode: 'ADJUSTMENT', qty: 10 },
      }),
      { params: Promise.resolve({ sku: 'LNS-ARC-001' }) },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { changed: boolean; log: unknown };
    expect(body.changed).toBe(false);
    expect(body.log).toBeNull();
    expect(mockLogs.length).toBe(0);
    expect(batchUpdateStockCellsSpy).not.toHaveBeenCalled();
  });

  it('rejects negative stock updates with 400', async () => {
    const negAdjust = await lensStockPatch(
      makeRequest('/api/lenses/LNS-ARC-001/stock', {
        method: 'PATCH',
        token: adminToken,
        body: { mode: 'ADJUSTMENT', qty: -1 },
      }),
      { params: Promise.resolve({ sku: 'LNS-ARC-001' }) },
    );
    expect(negAdjust.status).toBe(400);

    const negRestock = await frameStockPatch(
      makeRequest('/api/frames/FRM-ACE-104/stock', {
        method: 'PATCH',
        token: adminToken,
        body: { mode: 'RESTOCK', qty: -3 },
      }),
      { params: Promise.resolve({ sku: 'FRM-ACE-104' }) },
    );
    expect(negRestock.status).toBe(400);
  });

  it('blocks deleting a Frame_Type referenced by any frame (even ARCHIVED) with 409 (DR-03)', async () => {
    const inUse = await frameTypeDelete(
      makeRequest('/api/frame-types/FTYPE-001', { method: 'DELETE', token: superToken }),
      { params: Promise.resolve({ id: 'FTYPE-001' }) },
    );
    expect(inUse.status).toBe(409);

    const renameOk = await frameTypePatch(
      makeRequest('/api/frame-types/FTYPE-001', {
        method: 'PATCH',
        token: superToken,
        body: { type_name: 'Acetate Full-Rim' },
      }),
      { params: Promise.resolve({ id: 'FTYPE-001' }) },
    );
    expect(renameOk.status).toBe(200);

    const unusedDelete = await frameTypeDelete(
      makeRequest('/api/frame-types/FTYPE-002', { method: 'DELETE', token: superToken }),
      { params: Promise.resolve({ id: 'FTYPE-002' }) },
    );
    expect(unusedDelete.status).toBe(200);
    expect(mockFrameTypes.length).toBe(1);
  });

  it('excludes archived frames by default and returns counts on GET /api/frame-types (DR-02)', async () => {
    const defaultList = await framesGet(makeRequest('/api/frames', { token: adminToken }));
    expect(defaultList.status).toBe(200);
    expect(((await defaultList.json()) as { frames: FrameRecord[] }).frames.length).toBe(0);

    const withArchived = await framesGet(
      makeRequest('/api/frames?includeArchived=true', { token: superToken }),
    );
    expect(((await withArchived.json()) as { frames: FrameRecord[] }).frames.length).toBe(1);

    const typesRes = await frameTypesGet(makeRequest('/api/frame-types', { token: superToken }));
    const typesJson = (await typesRes.json()) as {
      frameTypes: Array<{ type_id: string; frame_count: number }>;
    };
    expect(typesJson.frameTypes.find((t) => t.type_id === 'FTYPE-001')?.frame_count).toBe(1);
  });
});
