import crypto from 'node:crypto';
import { invalidateDashboardCache } from '@/lib/dashboard-cache';
import { nowIstIso } from '@/lib/dates';
import { badRequest, conflict, notFound } from '@/lib/errors';
import { roundRupees } from '@/lib/money';
import { normalizeSku } from '@/lib/sanitize';
import {
  appendFrame,
  appendFrameType,
  appendLens,
  appendStockLogs,
  batchUpdateStockCells,
  deleteFrameTypeRow,
  listFrameTypes,
  listFrames,
  listLenses,
  readCatalogBundle,
  updateFrameRow,
  updateFrameTypeRow,
  updateLensRow,
} from '@/lib/sheets';
import {
  STANDARD_LENS_VARIETIES,
  type FrameRecord,
  type FrameTypeRecord,
  type LensRecord,
  type StockLogReason,
  type StockLogRecord,
} from '@/types/domain';

export type StockStatus = 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';

export interface LensWithStatus extends LensRecord {
  stock_status: StockStatus;
}

export interface FrameTypeWithCount extends FrameTypeRecord {
  frame_count: number;
}

export interface FrameWithDetails extends FrameRecord {
  type_name: string;
  stock_status: StockStatus;
}

export interface StockUpdateResult<T> {
  item: T;
  log: StockLogRecord | null;
  changed: boolean;
}

// ---------------------------------------------------------------------------
// Pure domain rules (unit-tested in tests/inventory-utils.test.ts)
// ---------------------------------------------------------------------------

/**
 * Classifies stock availability per FR-LENS-05:
 * - Out of Stock: stock_qty = 0
 * - Low Stock:    0 < stock_qty <= min_alert
 * - In Stock:     stock_qty > min_alert
 */
export function classifyStockStatus(stockQty: number, minAlert: number): StockStatus {
  if (stockQty <= 0) {
    return 'OUT_OF_STOCK';
  }
  if (stockQty <= minAlert) {
    return 'LOW_STOCK';
  }
  return 'IN_STOCK';
}

/**
 * Global case-insensitive SKU uniqueness check across both catalogs (DR-01).
 */
export function isSkuGloballyUnique(
  candidateSku: string,
  lensSkus: ReadonlyArray<string>,
  frameSkus: ReadonlyArray<string>,
): boolean {
  const normalized = normalizeSku(candidateSku);
  const existing = new Set<string>();
  for (const sku of lensSkus) existing.add(normalizeSku(sku));
  for (const sku of frameSkus) existing.add(normalizeSku(sku));
  return !existing.has(normalized);
}

/**
 * Pure stock transition rule (FR-LENS-04, FR-FRAME-03, DR-06):
 * - RESTOCK: adds positive qty -> delta > 0
 * - ADJUSTMENT: sets corrected count >= 0 -> delta = target - current
 *   (no-op when delta === 0; never emits a zero-delta Stock_Logs row)
 */
export function computeStockTransition(
  currentQty: number,
  mode: 'RESTOCK' | 'ADJUSTMENT',
  qty: number,
): { nextQty: number; deltaQty: number; reason: StockLogReason; changed: boolean } {
  if (!Number.isInteger(qty)) {
    throw badRequest('Quantity must be a whole number');
  }

  if (mode === 'RESTOCK') {
    if (qty <= 0) {
      throw badRequest('Restock quantity must be a positive whole number');
    }
    return {
      nextQty: currentQty + qty,
      deltaQty: qty,
      reason: 'RESTOCK',
      changed: true,
    };
  }

  if (qty < 0) {
    throw badRequest('Stock quantity cannot be negative');
  }
  const deltaQty = qty - currentQty;
  return {
    nextQty: qty,
    deltaQty,
    reason: 'ADJUSTMENT',
    changed: deltaQty !== 0,
  };
}

/**
 * DR-03: a Frame_Type referenced by ANY Frame_Inventory row (including ARCHIVED) cannot be deleted.
 */
export function isFrameTypeReferenced(
  typeId: string,
  frames: ReadonlyArray<Pick<FrameRecord, 'type_id'>>,
): boolean {
  return frames.some((f) => f.type_id === typeId);
}

/** Generates sequential FTYPE-NNN identifier. */
export function generateNextFrameTypeId(existingIds: ReadonlyArray<string>): string {
  let maxNum = 0;
  for (const id of existingIds) {
    const match = /^FTYPE-(\d+)$/.exec(id);
    if (match?.[1]) {
      maxNum = Math.max(maxNum, Number.parseInt(match[1], 10));
    }
  }
  return `FTYPE-${String(maxNum + 1).padStart(3, '0')}`;
}

/** Merges built-in standard lens varieties (FR-LENS-01) with custom runtime varieties (FR-LENS-02). */
export function mergeLensVarieties(lenses: ReadonlyArray<Pick<LensRecord, 'variety'>>): string[] {
  const result: string[] = [...STANDARD_LENS_VARIETIES];
  const seen = new Set(result.map((v) => v.toLowerCase()));
  const extras: string[] = [];
  for (const lens of lenses) {
    const trimmed = lens.variety.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      extras.push(trimmed);
    }
  }
  extras.sort((a, b) => a.localeCompare(b));
  return [...result, ...extras];
}

function buildStockLog(params: {
  skuCode: string;
  deltaQty: number;
  reason: StockLogReason;
  referenceId: string;
  performedBy: string;
  timestamp: string;
}): StockLogRecord {
  return {
    log_id: `LOG-${crypto.randomUUID()}`,
    timestamp: params.timestamp,
    sku_code: normalizeSku(params.skuCode),
    delta_qty: params.deltaQty,
    reason: params.reason,
    reference_id: params.referenceId,
    performed_by: params.performedBy,
  };
}

function enrichLens(lens: LensRecord): LensWithStatus {
  return {
    ...lens,
    stock_status: classifyStockStatus(lens.stock_qty, lens.min_alert),
  };
}

function enrichFrame(
  frame: FrameRecord,
  typeNameById: ReadonlyMap<string, string>,
): FrameWithDetails {
  return {
    ...frame,
    type_name: typeNameById.get(frame.type_id) ?? 'Unknown',
    stock_status: classifyStockStatus(frame.stock_qty, frame.min_alert),
  };
}

// ---------------------------------------------------------------------------
// Lens operations (FR-LENS-01 to 05)
// ---------------------------------------------------------------------------

export async function listLensesWithFilters(filters: {
  search?: string;
  variety?: string;
  status?: StockStatus;
  includeArchived?: boolean;
}): Promise<{ lenses: LensWithStatus[]; varieties: string[] }> {
  const rows = await listLenses();
  const allLenses = rows.map((r) => r.data);
  const varieties = mergeLensVarieties(allLenses);
  const searchLower = filters.search?.trim().toLowerCase() ?? '';
  const varietyLower = filters.variety?.trim().toLowerCase() ?? '';

  const filtered = allLenses
    .filter((l) => filters.includeArchived || l.status === 'ACTIVE')
    .map(enrichLens)
    .filter((l) => {
      if (varietyLower && l.variety.toLowerCase() !== varietyLower) {
        return false;
      }
      if (filters.status && l.stock_status !== filters.status) {
        return false;
      }
      if (
        searchLower &&
        !l.sku_code.toLowerCase().includes(searchLower) &&
        !l.variety.toLowerCase().includes(searchLower) &&
        !l.spec_index.toLowerCase().includes(searchLower)
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => a.sku_code.localeCompare(b.sku_code));

  return { lenses: filtered, varieties };
}

export async function createLensItem(
  input: {
    sku_code: string;
    variety: string;
    spec_index: string;
    unit_price: number;
    stock_qty: number;
    min_alert: number;
  },
  performedBy: string,
): Promise<LensWithStatus> {
  const skuCode = normalizeSku(input.sku_code);
  const { lenses, frames } = await readCatalogBundle();

  if (
    !isSkuGloballyUnique(
      skuCode,
      lenses.map((r) => r.data.sku_code),
      frames.map((r) => r.data.sku_code),
    )
  ) {
    throw conflict(`SKU "${skuCode}" already exists in the catalog`);
  }

  const timestamp = nowIstIso();
  const record: LensRecord = {
    sku_code: skuCode,
    variety: input.variety.trim(),
    spec_index: input.spec_index.trim(),
    unit_price: roundRupees(input.unit_price),
    stock_qty: input.stock_qty,
    min_alert: input.min_alert,
    status: 'ACTIVE',
    updated_at: timestamp,
  };

  await appendLens(record);

  if (record.stock_qty > 0) {
    await appendStockLogs([
      buildStockLog({
        skuCode: record.sku_code,
        deltaQty: record.stock_qty,
        reason: 'RESTOCK',
        referenceId: 'INITIAL',
        performedBy,
        timestamp,
      }),
    ]);
  }

  invalidateDashboardCache();
  return enrichLens(record);
}

export async function updateLensItem(
  rawSku: string,
  input: {
    variety?: string;
    spec_index?: string;
    unit_price?: number;
    min_alert?: number;
    status?: 'ACTIVE' | 'ARCHIVED';
  },
): Promise<LensWithStatus> {
  const skuCode = normalizeSku(rawSku);
  const rows = await listLenses();
  const target = rows.find((r) => r.data.sku_code === skuCode);
  if (!target) {
    throw notFound(`Lens SKU "${skuCode}" not found`);
  }

  const updated: LensRecord = {
    ...target.data,
    variety: input.variety !== undefined ? input.variety.trim() : target.data.variety,
    spec_index: input.spec_index !== undefined ? input.spec_index.trim() : target.data.spec_index,
    unit_price:
      input.unit_price !== undefined ? roundRupees(input.unit_price) : target.data.unit_price,
    min_alert: input.min_alert !== undefined ? input.min_alert : target.data.min_alert,
    status: input.status ?? target.data.status,
    updated_at: nowIstIso(),
  };

  await updateLensRow(target.rowNumber, updated);
  invalidateDashboardCache();
  return enrichLens(updated);
}

export async function updateLensStock(
  rawSku: string,
  input: { mode: 'RESTOCK' | 'ADJUSTMENT'; qty: number },
  performedBy: string,
): Promise<StockUpdateResult<LensWithStatus>> {
  const skuCode = normalizeSku(rawSku);
  const rows = await listLenses();
  const target = rows.find((r) => r.data.sku_code === skuCode);
  if (!target) {
    throw notFound(`Lens SKU "${skuCode}" not found`);
  }

  const transition = computeStockTransition(target.data.stock_qty, input.mode, input.qty);
  if (!transition.changed) {
    return {
      item: enrichLens(target.data),
      log: null,
      changed: false,
    };
  }

  const timestamp = nowIstIso();
  await batchUpdateStockCells([
    {
      category: 'LENS',
      rowNumber: target.rowNumber,
      stockQty: transition.nextQty,
      updatedAt: timestamp,
    },
  ]);

  const log = buildStockLog({
    skuCode,
    deltaQty: transition.deltaQty,
    reason: transition.reason,
    referenceId: '',
    performedBy,
    timestamp,
  });
  await appendStockLogs([log]);

  const updated: LensRecord = {
    ...target.data,
    stock_qty: transition.nextQty,
    updated_at: timestamp,
  };
  invalidateDashboardCache();
  return { item: enrichLens(updated), log, changed: true };
}

// ---------------------------------------------------------------------------
// Frame Type operations (FR-FRAME-01, DR-03)
// ---------------------------------------------------------------------------

export async function listFrameTypesWithCounts(): Promise<FrameTypeWithCount[]> {
  const [frameTypeRows, frameRows] = await Promise.all([listFrameTypes(), listFrames()]);
  const counts = new Map<string, number>();
  for (const row of frameRows) {
    counts.set(row.data.type_id, (counts.get(row.data.type_id) ?? 0) + 1);
  }
  return frameTypeRows
    .map((r) => ({
      ...r.data,
      frame_count: counts.get(r.data.type_id) ?? 0,
    }))
    .sort((a, b) => a.type_id.localeCompare(b.type_id));
}

export async function createFrameTypeItem(
  input: { type_name: string },
  createdBy: string,
): Promise<FrameTypeWithCount> {
  const typeName = input.type_name.trim();
  const rows = await listFrameTypes();
  if (rows.some((r) => r.data.type_name.toLowerCase() === typeName.toLowerCase())) {
    throw conflict(`Frame type "${typeName}" already exists`);
  }

  const record: FrameTypeRecord = {
    type_id: generateNextFrameTypeId(rows.map((r) => r.data.type_id)),
    type_name: typeName,
    created_by: createdBy,
    created_at: nowIstIso(),
  };

  await appendFrameType(record);
  return { ...record, frame_count: 0 };
}

export async function renameFrameTypeItem(
  typeId: string,
  input: { type_name: string },
): Promise<FrameTypeWithCount> {
  const cleanId = typeId.trim();
  const newName = input.type_name.trim();
  const [typeRows, frameRows] = await Promise.all([listFrameTypes(), listFrames()]);
  const target = typeRows.find((r) => r.data.type_id === cleanId);
  if (!target) {
    throw notFound(`Frame type "${cleanId}" not found`);
  }

  if (
    typeRows.some(
      (r) => r.data.type_id !== cleanId && r.data.type_name.toLowerCase() === newName.toLowerCase(),
    )
  ) {
    throw conflict(`Frame type "${newName}" already exists`);
  }

  const updated: FrameTypeRecord = {
    ...target.data,
    type_name: newName,
  };
  await updateFrameTypeRow(target.rowNumber, updated);
  invalidateDashboardCache();

  const frameCount = frameRows.filter((f) => f.data.type_id === cleanId).length;
  return { ...updated, frame_count: frameCount };
}

export async function deleteFrameTypeItem(typeId: string): Promise<void> {
  const cleanId = typeId.trim();
  const [typeRows, frameRows] = await Promise.all([listFrameTypes(), listFrames()]);
  const target = typeRows.find((r) => r.data.type_id === cleanId);
  if (!target) {
    throw notFound(`Frame type "${cleanId}" not found`);
  }

  if (
    isFrameTypeReferenced(
      cleanId,
      frameRows.map((r) => r.data),
    )
  ) {
    throw conflict(`Cannot delete frame type "${target.data.type_name}" while frames reference it`);
  }

  await deleteFrameTypeRow(target.rowNumber);
}

// ---------------------------------------------------------------------------
// Frame Inventory operations (FR-FRAME-01 to 04)
// ---------------------------------------------------------------------------

export async function listFramesWithFilters(filters: {
  search?: string;
  typeId?: string;
  status?: StockStatus;
  includeArchived?: boolean;
}): Promise<{ frames: FrameWithDetails[]; frameTypes: FrameTypeRecord[] }> {
  const { frameTypes, frames } = await readCatalogBundle();
  const typeRecords = frameTypes.map((r) => r.data);
  const typeNameById = new Map<string, string>(typeRecords.map((t) => [t.type_id, t.type_name]));
  const searchLower = filters.search?.trim().toLowerCase() ?? '';
  const typeIdFilter = filters.typeId?.trim() ?? '';

  const filtered = frames
    .map((r) => r.data)
    .filter((f) => filters.includeArchived || f.status === 'ACTIVE')
    .map((f) => enrichFrame(f, typeNameById))
    .filter((f) => {
      if (typeIdFilter && f.type_id !== typeIdFilter) {
        return false;
      }
      if (filters.status && f.stock_status !== filters.status) {
        return false;
      }
      if (
        searchLower &&
        !f.sku_code.toLowerCase().includes(searchLower) &&
        !f.type_name.toLowerCase().includes(searchLower) &&
        !f.model_name.toLowerCase().includes(searchLower) &&
        !f.color_size.toLowerCase().includes(searchLower)
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => a.sku_code.localeCompare(b.sku_code));

  return {
    frames: filtered,
    frameTypes: typeRecords.sort((a, b) => a.type_name.localeCompare(b.type_name)),
  };
}

export async function createFrameItem(
  input: {
    sku_code: string;
    type_id: string;
    model_name: string;
    color_size: string;
    unit_price: number;
    stock_qty: number;
    min_alert: number;
  },
  performedBy: string,
): Promise<FrameWithDetails> {
  const skuCode = normalizeSku(input.sku_code);
  const { lenses, frameTypes, frames } = await readCatalogBundle();

  if (
    !isSkuGloballyUnique(
      skuCode,
      lenses.map((r) => r.data.sku_code),
      frames.map((r) => r.data.sku_code),
    )
  ) {
    throw conflict(`SKU "${skuCode}" already exists in the catalog`);
  }

  const frameType = frameTypes.find((t) => t.data.type_id === input.type_id.trim())?.data;
  if (!frameType) {
    throw badRequest(`Frame type "${input.type_id}" does not exist`);
  }

  const timestamp = nowIstIso();
  const record: FrameRecord = {
    sku_code: skuCode,
    type_id: frameType.type_id,
    model_name: input.model_name.trim(),
    color_size: input.color_size.trim(),
    unit_price: roundRupees(input.unit_price),
    stock_qty: input.stock_qty,
    min_alert: input.min_alert,
    status: 'ACTIVE',
    updated_at: timestamp,
  };

  await appendFrame(record);

  if (record.stock_qty > 0) {
    await appendStockLogs([
      buildStockLog({
        skuCode: record.sku_code,
        deltaQty: record.stock_qty,
        reason: 'RESTOCK',
        referenceId: 'INITIAL',
        performedBy,
        timestamp,
      }),
    ]);
  }

  invalidateDashboardCache();
  return enrichFrame(record, new Map([[frameType.type_id, frameType.type_name]]));
}

export async function updateFrameItem(
  rawSku: string,
  input: {
    type_id?: string;
    model_name?: string;
    color_size?: string;
    unit_price?: number;
    min_alert?: number;
    status?: 'ACTIVE' | 'ARCHIVED';
  },
): Promise<FrameWithDetails> {
  const skuCode = normalizeSku(rawSku);
  const { frameTypes, frames } = await readCatalogBundle();
  const target = frames.find((r) => r.data.sku_code === skuCode);
  if (!target) {
    throw notFound(`Frame SKU "${skuCode}" not found`);
  }

  const typeNameById = new Map<string, string>(
    frameTypes.map((t) => [t.data.type_id, t.data.type_name]),
  );
  const nextTypeId = input.type_id !== undefined ? input.type_id.trim() : target.data.type_id;
  if (!typeNameById.has(nextTypeId)) {
    throw badRequest(`Frame type "${nextTypeId}" does not exist`);
  }

  const updated: FrameRecord = {
    ...target.data,
    type_id: nextTypeId,
    model_name: input.model_name !== undefined ? input.model_name.trim() : target.data.model_name,
    color_size: input.color_size !== undefined ? input.color_size.trim() : target.data.color_size,
    unit_price:
      input.unit_price !== undefined ? roundRupees(input.unit_price) : target.data.unit_price,
    min_alert: input.min_alert !== undefined ? input.min_alert : target.data.min_alert,
    status: input.status ?? target.data.status,
    updated_at: nowIstIso(),
  };

  await updateFrameRow(target.rowNumber, updated);
  invalidateDashboardCache();
  return enrichFrame(updated, typeNameById);
}

export async function updateFrameStock(
  rawSku: string,
  input: { mode: 'RESTOCK' | 'ADJUSTMENT'; qty: number },
  performedBy: string,
): Promise<StockUpdateResult<FrameWithDetails>> {
  const skuCode = normalizeSku(rawSku);
  const { frameTypes, frames } = await readCatalogBundle();
  const target = frames.find((r) => r.data.sku_code === skuCode);
  if (!target) {
    throw notFound(`Frame SKU "${skuCode}" not found`);
  }

  const typeNameById = new Map<string, string>(
    frameTypes.map((t) => [t.data.type_id, t.data.type_name]),
  );
  const transition = computeStockTransition(target.data.stock_qty, input.mode, input.qty);
  if (!transition.changed) {
    return {
      item: enrichFrame(target.data, typeNameById),
      log: null,
      changed: false,
    };
  }

  const timestamp = nowIstIso();
  await batchUpdateStockCells([
    {
      category: 'FRAME',
      rowNumber: target.rowNumber,
      stockQty: transition.nextQty,
      updatedAt: timestamp,
    },
  ]);

  const log = buildStockLog({
    skuCode,
    deltaQty: transition.deltaQty,
    reason: transition.reason,
    referenceId: '',
    performedBy,
    timestamp,
  });
  await appendStockLogs([log]);

  const updated: FrameRecord = {
    ...target.data,
    stock_qty: transition.nextQty,
    updated_at: timestamp,
  };
  invalidateDashboardCache();
  return { item: enrichFrame(updated, typeNameById), log, changed: true };
}
