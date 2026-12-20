import { google, sheets_v4 } from 'googleapis';
import { getSheetsEnv } from '@/lib/env';
import { rateLimited } from '@/lib/errors';
import { roundRupees } from '@/lib/money';
import {
  neutralizeSheetFormula,
  normalizeSku,
  normalizeUsername,
  stripFormulaEscape,
} from '@/lib/sanitize';
import type {
  FrameRecord,
  FrameTypeRecord,
  InvoiceRecord,
  ItemStatus,
  LensRecord,
  StockLogReason,
  StockLogRecord,
  UserRecord,
  UserRole,
  UserStatus,
} from '@/types/domain';

/**
 * Single data-access module for Google Sheets API v4 (C-04, SRS Section 3).
 * No other module may reference worksheet names, A1 ranges, or column indices.
 */

export const SHEET_NAMES = {
  USERS: 'Users',
  LENS_CATALOG: 'Lens_Catalog',
  FRAME_TYPES: 'Frame_Types',
  FRAME_INVENTORY: 'Frame_Inventory',
  INVOICES: 'Invoices',
  STOCK_LOGS: 'Stock_Logs',
} as const;

export type SheetName = (typeof SHEET_NAMES)[keyof typeof SHEET_NAMES];

/** Exact Row 1 headers per SRS Section 3.1 - 3.6. */
export const SHEET_HEADERS = {
  [SHEET_NAMES.USERS]: ['user_id', 'username', 'password_hash', 'role', 'status'],
  [SHEET_NAMES.LENS_CATALOG]: [
    'sku_code',
    'variety',
    'spec_index',
    'unit_price',
    'stock_qty',
    'min_alert',
    'status',
    'updated_at',
  ],
  [SHEET_NAMES.FRAME_TYPES]: ['type_id', 'type_name', 'created_by', 'created_at'],
  [SHEET_NAMES.FRAME_INVENTORY]: [
    'sku_code',
    'type_id',
    'model_name',
    'color_size',
    'unit_price',
    'stock_qty',
    'min_alert',
    'status',
    'updated_at',
  ],
  [SHEET_NAMES.INVOICES]: [
    'invoice_no',
    'date_time',
    'customer_name',
    'customer_phone',
    'customer_email',
    'items_json',
    'subtotal',
    'discount',
    'grand_total',
    'billed_by',
    'pdf_url',
  ],
  [SHEET_NAMES.STOCK_LOGS]: [
    'log_id',
    'timestamp',
    'sku_code',
    'delta_qty',
    'reason',
    'reference_id',
    'performed_by',
  ],
} as const satisfies Record<SheetName, readonly string[]>;

/** Enum data-validation rules applied by scripts/setup-sheets.ts (DEP-02). */
export interface EnumColumnValidation {
  sheet: SheetName;
  columnIndex: number; // 0-based
  values: readonly string[];
}

export const SHEET_ENUM_VALIDATIONS: readonly EnumColumnValidation[] = [
  { sheet: SHEET_NAMES.USERS, columnIndex: 3, values: ['SUPER_ADMIN', 'ADMIN'] },
  { sheet: SHEET_NAMES.USERS, columnIndex: 4, values: ['ACTIVE', 'DISABLED'] },
  { sheet: SHEET_NAMES.LENS_CATALOG, columnIndex: 6, values: ['ACTIVE', 'ARCHIVED'] },
  { sheet: SHEET_NAMES.FRAME_INVENTORY, columnIndex: 7, values: ['ACTIVE', 'ARCHIVED'] },
  { sheet: SHEET_NAMES.STOCK_LOGS, columnIndex: 4, values: ['SALE', 'RESTOCK', 'ADJUSTMENT'] },
];

/** Columns formatted as plain text (@) so Sheets never coerces leading zeros or phone numbers. */
export const SHEET_TEXT_COLUMNS: readonly { sheet: SheetName; columnIndex: number }[] = [
  { sheet: SHEET_NAMES.INVOICES, columnIndex: 3 },
];

const COL = {
  USERS: { USER_ID: 0, USERNAME: 1, PASSWORD_HASH: 2, ROLE: 3, STATUS: 4 },
  LENS: {
    SKU_CODE: 0,
    VARIETY: 1,
    SPEC_INDEX: 2,
    UNIT_PRICE: 3,
    STOCK_QTY: 4,
    MIN_ALERT: 5,
    STATUS: 6,
    UPDATED_AT: 7,
  },
  FRAME_TYPES: { TYPE_ID: 0, TYPE_NAME: 1, CREATED_BY: 2, CREATED_AT: 3 },
  FRAME: {
    SKU_CODE: 0,
    TYPE_ID: 1,
    MODEL_NAME: 2,
    COLOR_SIZE: 3,
    UNIT_PRICE: 4,
    STOCK_QTY: 5,
    MIN_ALERT: 6,
    STATUS: 7,
    UPDATED_AT: 8,
  },
  INVOICES: {
    INVOICE_NO: 0,
    DATE_TIME: 1,
    CUSTOMER_NAME: 2,
    CUSTOMER_PHONE: 3,
    CUSTOMER_EMAIL: 4,
    ITEMS_JSON: 5,
    SUBTOTAL: 6,
    DISCOUNT: 7,
    GRAND_TOTAL: 8,
    BILLED_BY: 9,
    PDF_URL: 10,
  },
  STOCK_LOGS: {
    LOG_ID: 0,
    TIMESTAMP: 1,
    SKU_CODE: 2,
    DELTA_QTY: 3,
    REASON: 4,
    REFERENCE_ID: 5,
    PERFORMED_BY: 6,
  },
} as const;

const COL_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'] as const;

function colLetter(index: number): string {
  const letter = COL_LETTERS[index];
  if (!letter) {
    throw new Error(`Unsupported column index: ${index}`);
  }
  return letter;
}

function fullRange(sheet: SheetName): string {
  const lastCol = colLetter(SHEET_HEADERS[sheet].length - 1);
  return `${sheet}!A2:${lastCol}`;
}

function rowRange(sheet: SheetName, rowNumber: number): string {
  const lastCol = colLetter(SHEET_HEADERS[sheet].length - 1);
  return `${sheet}!A${rowNumber}:${lastCol}${rowNumber}`;
}

function cellRange(sheet: SheetName, colIndex: number, rowNumber: number): string {
  const letter = colLetter(colIndex);
  return `${sheet}!${letter}${rowNumber}`;
}

function cellString(row: readonly unknown[], index: number): string {
  const value = row[index];
  return value === undefined || value === null ? '' : String(value);
}

function cellText(row: readonly unknown[], index: number): string {
  return stripFormulaEscape(cellString(row, index));
}

function cellNumber(row: readonly unknown[], index: number): number {
  const raw = cellString(row, index).trim();
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

function cellInt(row: readonly unknown[], index: number): number {
  return Math.trunc(cellNumber(row, index));
}

function isNonEmptyRow(row: readonly unknown[] | undefined): row is readonly unknown[] {
  if (!row || row.length === 0) {
    return false;
  }
  return cellString(row, 0).trim().length > 0;
}

export interface SheetRow<T> {
  /** 1-based worksheet row number (data starts at row 2). */
  rowNumber: number;
  data: T;
}

// ---------------------------------------------------------------------------
// Row mappers (to / from raw sheet rows)
// ---------------------------------------------------------------------------

function mapUserRow(row: readonly unknown[], rowNumber: number): SheetRow<UserRecord> {
  return {
    rowNumber,
    data: {
      user_id: cellString(row, COL.USERS.USER_ID).trim(),
      username: normalizeUsername(cellText(row, COL.USERS.USERNAME)),
      password_hash: cellString(row, COL.USERS.PASSWORD_HASH),
      role: (cellString(row, COL.USERS.ROLE).trim() === 'SUPER_ADMIN'
        ? 'SUPER_ADMIN'
        : 'ADMIN') as UserRole,
      status: (cellString(row, COL.USERS.STATUS).trim() === 'DISABLED'
        ? 'DISABLED'
        : 'ACTIVE') as UserStatus,
    },
  };
}

function serializeUserRow(u: UserRecord): (string | number)[] {
  return [
    u.user_id,
    neutralizeSheetFormula(normalizeUsername(u.username)),
    u.password_hash,
    u.role,
    u.status,
  ];
}

function mapLensRow(row: readonly unknown[], rowNumber: number): SheetRow<LensRecord> {
  return {
    rowNumber,
    data: {
      sku_code: normalizeSku(cellString(row, COL.LENS.SKU_CODE)),
      variety: cellText(row, COL.LENS.VARIETY),
      spec_index: cellText(row, COL.LENS.SPEC_INDEX),
      unit_price: roundRupees(cellNumber(row, COL.LENS.UNIT_PRICE)),
      stock_qty: cellInt(row, COL.LENS.STOCK_QTY),
      min_alert: cellInt(row, COL.LENS.MIN_ALERT),
      status: (cellString(row, COL.LENS.STATUS).trim() === 'ARCHIVED'
        ? 'ARCHIVED'
        : 'ACTIVE') as ItemStatus,
      updated_at: cellString(row, COL.LENS.UPDATED_AT),
    },
  };
}

function serializeLensRow(l: LensRecord): (string | number)[] {
  return [
    normalizeSku(l.sku_code),
    neutralizeSheetFormula(l.variety.trim()),
    neutralizeSheetFormula(l.spec_index.trim()),
    roundRupees(l.unit_price),
    l.stock_qty,
    l.min_alert,
    l.status,
    l.updated_at,
  ];
}

function mapFrameTypeRow(row: readonly unknown[], rowNumber: number): SheetRow<FrameTypeRecord> {
  return {
    rowNumber,
    data: {
      type_id: cellString(row, COL.FRAME_TYPES.TYPE_ID).trim(),
      type_name: cellText(row, COL.FRAME_TYPES.TYPE_NAME),
      created_by: cellText(row, COL.FRAME_TYPES.CREATED_BY),
      created_at: cellString(row, COL.FRAME_TYPES.CREATED_AT),
    },
  };
}

function serializeFrameTypeRow(ft: FrameTypeRecord): (string | number)[] {
  return [
    ft.type_id,
    neutralizeSheetFormula(ft.type_name.trim()),
    neutralizeSheetFormula(ft.created_by),
    ft.created_at,
  ];
}

function mapFrameRow(row: readonly unknown[], rowNumber: number): SheetRow<FrameRecord> {
  return {
    rowNumber,
    data: {
      sku_code: normalizeSku(cellString(row, COL.FRAME.SKU_CODE)),
      type_id: cellString(row, COL.FRAME.TYPE_ID).trim(),
      model_name: cellText(row, COL.FRAME.MODEL_NAME),
      color_size: cellText(row, COL.FRAME.COLOR_SIZE),
      unit_price: roundRupees(cellNumber(row, COL.FRAME.UNIT_PRICE)),
      stock_qty: cellInt(row, COL.FRAME.STOCK_QTY),
      min_alert: cellInt(row, COL.FRAME.MIN_ALERT),
      status: (cellString(row, COL.FRAME.STATUS).trim() === 'ARCHIVED'
        ? 'ARCHIVED'
        : 'ACTIVE') as ItemStatus,
      updated_at: cellString(row, COL.FRAME.UPDATED_AT),
    },
  };
}

function serializeFrameRow(f: FrameRecord): (string | number)[] {
  return [
    normalizeSku(f.sku_code),
    f.type_id,
    neutralizeSheetFormula(f.model_name.trim()),
    neutralizeSheetFormula(f.color_size.trim()),
    roundRupees(f.unit_price),
    f.stock_qty,
    f.min_alert,
    f.status,
    f.updated_at,
  ];
}

function mapInvoiceRow(row: readonly unknown[], rowNumber: number): SheetRow<InvoiceRecord> {
  return {
    rowNumber,
    data: {
      invoice_no: cellString(row, COL.INVOICES.INVOICE_NO).trim(),
      date_time: cellString(row, COL.INVOICES.DATE_TIME),
      customer_name: cellText(row, COL.INVOICES.CUSTOMER_NAME),
      customer_phone: cellString(row, COL.INVOICES.CUSTOMER_PHONE).trim(),
      customer_email: cellText(row, COL.INVOICES.CUSTOMER_EMAIL),
      items_json: cellString(row, COL.INVOICES.ITEMS_JSON),
      subtotal: roundRupees(cellNumber(row, COL.INVOICES.SUBTOTAL)),
      discount: roundRupees(cellNumber(row, COL.INVOICES.DISCOUNT)),
      grand_total: roundRupees(cellNumber(row, COL.INVOICES.GRAND_TOTAL)),
      billed_by: cellText(row, COL.INVOICES.BILLED_BY),
      pdf_url: cellString(row, COL.INVOICES.PDF_URL),
    },
  };
}

function serializeInvoiceRow(inv: InvoiceRecord): (string | number)[] {
  return [
    inv.invoice_no,
    inv.date_time,
    neutralizeSheetFormula(inv.customer_name.trim()),
    // Stored as RAW string so Sheets never strips leading zeros or formats as number.
    String(inv.customer_phone),
    neutralizeSheetFormula(inv.customer_email.trim()),
    inv.items_json,
    roundRupees(inv.subtotal),
    roundRupees(inv.discount),
    roundRupees(inv.grand_total),
    neutralizeSheetFormula(inv.billed_by),
    inv.pdf_url,
  ];
}

function mapStockLogRow(row: readonly unknown[], rowNumber: number): SheetRow<StockLogRecord> {
  const rawReason = cellString(row, COL.STOCK_LOGS.REASON).trim();
  const reason: StockLogReason =
    rawReason === 'SALE' || rawReason === 'RESTOCK' ? rawReason : 'ADJUSTMENT';
  return {
    rowNumber,
    data: {
      log_id: cellString(row, COL.STOCK_LOGS.LOG_ID).trim(),
      timestamp: cellString(row, COL.STOCK_LOGS.TIMESTAMP),
      sku_code: normalizeSku(cellString(row, COL.STOCK_LOGS.SKU_CODE)),
      delta_qty: cellInt(row, COL.STOCK_LOGS.DELTA_QTY),
      reason,
      reference_id: cellText(row, COL.STOCK_LOGS.REFERENCE_ID),
      performed_by: cellText(row, COL.STOCK_LOGS.PERFORMED_BY),
    },
  };
}

function serializeStockLogRow(log: StockLogRecord): (string | number)[] {
  return [
    log.log_id,
    log.timestamp,
    normalizeSku(log.sku_code),
    log.delta_qty,
    log.reason,
    neutralizeSheetFormula(log.reference_id),
    neutralizeSheetFormula(log.performed_by),
  ];
}

// ---------------------------------------------------------------------------
// Authenticated client & HTTP 429 exponential backoff (NFR-REL-04)
// ---------------------------------------------------------------------------

let cachedClient: { client: sheets_v4.Sheets; spreadsheetId: string } | null = null;

export function getSheetsClient(): { client: sheets_v4.Sheets; spreadsheetId: string } {
  if (cachedClient) {
    return cachedClient;
  }
  const env = getSheetsEnv();
  const auth = new google.auth.JWT({
    email: env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    key: env.GOOGLE_PRIVATE_KEY,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });
  const client = google.sheets({ version: 'v4', auth });
  cachedClient = { client, spreadsheetId: env.GOOGLE_SHEET_ID };
  return cachedClient;
}

function getHttpStatus(err: unknown): number | undefined {
  if (typeof err !== 'object' || err === null) {
    return undefined;
  }
  const record = err as { code?: unknown; response?: { status?: unknown } };
  if (typeof record.response?.status === 'number') {
    return record.response.status;
  }
  if (typeof record.code === 'number') {
    return record.code;
  }
  return undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Executes a Google Sheets call with exponential backoff on HTTP 429 / 503
 * up to 3 retries (NFR-REL-04).
 */
export async function withSheetsRetry<T>(operation: () => Promise<T>, maxRetries = 3): Promise<T> {
  let attempt = 0;
  for (;;) {
    try {
      return await operation();
    } catch (err) {
      const status = getHttpStatus(err);
      const isRetryable = status === 429 || status === 503;
      if (!isRetryable || attempt >= maxRetries) {
        if (status === 429) {
          throw rateLimited('Google Sheets quota exceeded. Please try again in a few seconds.');
        }
        throw err;
      }
      const baseDelayMs = 500 * Math.pow(2, attempt);
      const jitterMs = Math.floor(Math.random() * 200);
      await sleep(baseDelayMs + jitterMs);
      attempt += 1;
    }
  }
}

// ---------------------------------------------------------------------------
// Generic batch helpers (C-03)
// ---------------------------------------------------------------------------

async function batchGetValues(ranges: string[]): Promise<(unknown[][] | undefined)[]> {
  const { client, spreadsheetId } = getSheetsClient();
  const res = await withSheetsRetry(() =>
    client.spreadsheets.values.batchGet({
      spreadsheetId,
      ranges,
      valueRenderOption: 'UNFORMATTED_VALUE',
      dateTimeRenderOption: 'FORMATTED_STRING',
    }),
  );
  const valueRanges = res.data.valueRanges ?? [];
  return ranges.map((_, idx) => valueRanges[idx]?.values as unknown[][] | undefined);
}

function mapRows<T>(
  values: unknown[][] | undefined,
  mapper: (row: readonly unknown[], rowNumber: number) => SheetRow<T>,
): SheetRow<T>[] {
  if (!values) {
    return [];
  }
  const result: SheetRow<T>[] = [];
  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    if (isNonEmptyRow(row)) {
      result.push(mapper(row, i + 2));
    }
  }
  return result;
}

async function appendRows(sheet: SheetName, values: (string | number)[][]): Promise<void> {
  if (values.length === 0) {
    return;
  }
  const { client, spreadsheetId } = getSheetsClient();
  await withSheetsRetry(() =>
    client.spreadsheets.values.append({
      spreadsheetId,
      range: `${sheet}!A1`,
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values },
    }),
  );
}

async function updateRow(
  sheet: SheetName,
  rowNumber: number,
  values: (string | number)[],
): Promise<void> {
  const { client, spreadsheetId } = getSheetsClient();
  await withSheetsRetry(() =>
    client.spreadsheets.values.update({
      spreadsheetId,
      range: rowRange(sheet, rowNumber),
      valueInputOption: 'RAW',
      requestBody: { values: [values] },
    }),
  );
}

async function batchUpdateRanges(
  data: { range: string; values: (string | number)[][] }[],
): Promise<void> {
  if (data.length === 0) {
    return;
  }
  const { client, spreadsheetId } = getSheetsClient();
  await withSheetsRetry(() =>
    client.spreadsheets.values.batchUpdate({
      spreadsheetId,
      requestBody: {
        valueInputOption: 'RAW',
        data,
      },
    }),
  );
}

// ---------------------------------------------------------------------------
// Typed domain read/write API
// ---------------------------------------------------------------------------

export async function listUsers(): Promise<SheetRow<UserRecord>[]> {
  const [rows] = await batchGetValues([fullRange(SHEET_NAMES.USERS)]);
  return mapRows(rows, mapUserRow);
}

export async function appendUser(user: UserRecord): Promise<void> {
  await appendRows(SHEET_NAMES.USERS, [serializeUserRow(user)]);
}

export async function updateUserRow(rowNumber: number, user: UserRecord): Promise<void> {
  await updateRow(SHEET_NAMES.USERS, rowNumber, serializeUserRow(user));
}

export async function listLenses(): Promise<SheetRow<LensRecord>[]> {
  const [rows] = await batchGetValues([fullRange(SHEET_NAMES.LENS_CATALOG)]);
  return mapRows(rows, mapLensRow);
}

export async function appendLens(lens: LensRecord): Promise<void> {
  await appendRows(SHEET_NAMES.LENS_CATALOG, [serializeLensRow(lens)]);
}

export async function updateLensRow(rowNumber: number, lens: LensRecord): Promise<void> {
  await updateRow(SHEET_NAMES.LENS_CATALOG, rowNumber, serializeLensRow(lens));
}

export async function listFrameTypes(): Promise<SheetRow<FrameTypeRecord>[]> {
  const [rows] = await batchGetValues([fullRange(SHEET_NAMES.FRAME_TYPES)]);
  return mapRows(rows, mapFrameTypeRow);
}

export async function appendFrameType(frameType: FrameTypeRecord): Promise<void> {
  await appendRows(SHEET_NAMES.FRAME_TYPES, [serializeFrameTypeRow(frameType)]);
}

export async function updateFrameTypeRow(
  rowNumber: number,
  frameType: FrameTypeRecord,
): Promise<void> {
  await updateRow(SHEET_NAMES.FRAME_TYPES, rowNumber, serializeFrameTypeRow(frameType));
}

/**
 * Deletes a single Frame_Types row (only permitted when unreferenced; enforced by service, DR-03).
 */
export async function deleteFrameTypeRow(rowNumber: number): Promise<void> {
  const { client, spreadsheetId } = getSheetsClient();
  const meta = await withSheetsRetry(() =>
    client.spreadsheets.get({
      spreadsheetId,
      fields: 'sheets(properties(sheetId,title))',
    }),
  );
  const sheetId = meta.data.sheets?.find((s) => s.properties?.title === SHEET_NAMES.FRAME_TYPES)
    ?.properties?.sheetId;

  if (typeof sheetId !== 'number') {
    throw new Error(`Worksheet "${SHEET_NAMES.FRAME_TYPES}" not found`);
  }

  await withSheetsRetry(() =>
    client.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [
          {
            deleteDimension: {
              range: {
                sheetId,
                dimension: 'ROWS',
                startIndex: rowNumber - 1,
                endIndex: rowNumber,
              },
            },
          },
        ],
      },
    }),
  );
}

export async function listFrames(): Promise<SheetRow<FrameRecord>[]> {
  const [rows] = await batchGetValues([fullRange(SHEET_NAMES.FRAME_INVENTORY)]);
  return mapRows(rows, mapFrameRow);
}

export async function appendFrame(frame: FrameRecord): Promise<void> {
  await appendRows(SHEET_NAMES.FRAME_INVENTORY, [serializeFrameRow(frame)]);
}

export async function updateFrameRow(rowNumber: number, frame: FrameRecord): Promise<void> {
  await updateRow(SHEET_NAMES.FRAME_INVENTORY, rowNumber, serializeFrameRow(frame));
}

export async function listInvoices(): Promise<SheetRow<InvoiceRecord>[]> {
  const [rows] = await batchGetValues([fullRange(SHEET_NAMES.INVOICES)]);
  return mapRows(rows, mapInvoiceRow);
}

/** Invoices are immutable (FR-HIST-03); only append is exposed. */
export async function appendInvoice(invoice: InvoiceRecord): Promise<void> {
  await appendRows(SHEET_NAMES.INVOICES, [serializeInvoiceRow(invoice)]);
}

export async function listStockLogs(): Promise<SheetRow<StockLogRecord>[]> {
  const [rows] = await batchGetValues([fullRange(SHEET_NAMES.STOCK_LOGS)]);
  return mapRows(rows, mapStockLogRow);
}

/** Stock_Logs is append-only (DR-06); no update or delete functions exist. */
export async function appendStockLogs(logs: StockLogRecord[]): Promise<void> {
  if (logs.length === 0) {
    return;
  }
  await appendRows(SHEET_NAMES.STOCK_LOGS, logs.map(serializeStockLogRow));
}

// ---------------------------------------------------------------------------
// Combined single-roundtrip batch reads & atomic stock updates (C-03, Sec. 7)
// ---------------------------------------------------------------------------

/** Reads Lenses, Frame Types, and Frames in a single batchGet call. */
export async function readCatalogBundle(): Promise<{
  lenses: SheetRow<LensRecord>[];
  frameTypes: SheetRow<FrameTypeRecord>[];
  frames: SheetRow<FrameRecord>[];
}> {
  const [lensRows, typeRows, frameRows] = await batchGetValues([
    fullRange(SHEET_NAMES.LENS_CATALOG),
    fullRange(SHEET_NAMES.FRAME_TYPES),
    fullRange(SHEET_NAMES.FRAME_INVENTORY),
  ]);
  return {
    lenses: mapRows(lensRows, mapLensRow),
    frameTypes: mapRows(typeRows, mapFrameTypeRow),
    frames: mapRows(frameRows, mapFrameRow),
  };
}

/** Reads Lenses, Frame Types, Frames, and Invoices in one batchGet (FR-DASH, NFR-PERF-02). */
export async function readDashboardBundle(): Promise<{
  lenses: SheetRow<LensRecord>[];
  frameTypes: SheetRow<FrameTypeRecord>[];
  frames: SheetRow<FrameRecord>[];
  invoices: SheetRow<InvoiceRecord>[];
}> {
  const [lensRows, typeRows, frameRows, invoiceRows] = await batchGetValues([
    fullRange(SHEET_NAMES.LENS_CATALOG),
    fullRange(SHEET_NAMES.FRAME_TYPES),
    fullRange(SHEET_NAMES.FRAME_INVENTORY),
    fullRange(SHEET_NAMES.INVOICES),
  ]);
  return {
    lenses: mapRows(lensRows, mapLensRow),
    frameTypes: mapRows(typeRows, mapFrameTypeRow),
    frames: mapRows(frameRows, mapFrameRow),
    invoices: mapRows(invoiceRows, mapInvoiceRow),
  };
}

/** Reads Lenses, Frames, Frame Types, and Invoices in one batchGet for billing Step 1. */
export async function readBillingBundle(): Promise<{
  lenses: SheetRow<LensRecord>[];
  frameTypes: SheetRow<FrameTypeRecord>[];
  frames: SheetRow<FrameRecord>[];
  invoices: SheetRow<InvoiceRecord>[];
}> {
  return readDashboardBundle();
}

export interface StockCellUpdate {
  category: 'LENS' | 'FRAME';
  rowNumber: number;
  stockQty: number;
  updatedAt: string;
}

/**
 * Re-reads exact stock cells immediately before writing (Section 7 pre-write race check).
 */
export async function readStockQuantities(
  targets: ReadonlyArray<{ category: 'LENS' | 'FRAME'; rowNumber: number }>,
): Promise<number[]> {
  if (targets.length === 0) {
    return [];
  }
  const ranges = targets.map((t) =>
    t.category === 'LENS'
      ? cellRange(SHEET_NAMES.LENS_CATALOG, COL.LENS.STOCK_QTY, t.rowNumber)
      : cellRange(SHEET_NAMES.FRAME_INVENTORY, COL.FRAME.STOCK_QTY, t.rowNumber),
  );
  const values = await batchGetValues(ranges);
  return values.map((matrix) => {
    const first = matrix?.[0]?.[0];
    const parsed = Number(first);
    return Number.isFinite(parsed) ? Math.trunc(parsed) : 0;
  });
}

/**
 * Atomically updates stock_qty and updated_at across lenses and frames in a single
 * spreadsheets.values.batchUpdate call (SRS Section 7, Step 5 & rollback Step 6).
 */
export async function batchUpdateStockCells(
  updates: ReadonlyArray<StockCellUpdate>,
): Promise<void> {
  if (updates.length === 0) {
    return;
  }
  const data = updates.flatMap((u) => {
    if (u.category === 'LENS') {
      return [
        {
          range: cellRange(SHEET_NAMES.LENS_CATALOG, COL.LENS.STOCK_QTY, u.rowNumber),
          values: [[u.stockQty]],
        },
        {
          range: cellRange(SHEET_NAMES.LENS_CATALOG, COL.LENS.UPDATED_AT, u.rowNumber),
          values: [[u.updatedAt]],
        },
      ];
    }
    return [
      {
        range: cellRange(SHEET_NAMES.FRAME_INVENTORY, COL.FRAME.STOCK_QTY, u.rowNumber),
        values: [[u.stockQty]],
      },
      {
        range: cellRange(SHEET_NAMES.FRAME_INVENTORY, COL.FRAME.UPDATED_AT, u.rowNumber),
        values: [[u.updatedAt]],
      },
    ];
  });
  await batchUpdateRanges(data);
}

// ---------------------------------------------------------------------------
// Setup / migration helpers (used only by scripts/setup-sheets.ts, DEP-02)
// ---------------------------------------------------------------------------

/** Returns the count of non-empty data rows (row 2+) for each requested existing sheet. */
export async function countDataRowsBySheet(
  sheetTitles: ReadonlyArray<string>,
): Promise<Record<string, number>> {
  if (sheetTitles.length === 0) {
    return {};
  }
  const ranges = sheetTitles.map((title) => {
    const knownHeaders = SHEET_HEADERS[title as SheetName];
    const lastCol = knownHeaders ? colLetter(knownHeaders.length - 1) : 'Z';
    return `${title}!A2:${lastCol}`;
  });
  const values = await batchGetValues(ranges);
  const counts: Record<string, number> = {};
  for (let i = 0; i < sheetTitles.length; i++) {
    const title = sheetTitles[i];
    if (!title) continue;
    const rows = values[i] ?? [];
    counts[title] = rows.filter((row) =>
      row.some((cell) => cell !== undefined && cell !== null && String(cell).trim().length > 0),
    ).length;
  }
  return counts;
}

/** Checks whether an arbitrary worksheet title (e.g. default "Sheet1") has any non-empty cell. */
export async function isSheetCompletelyEmpty(sheetTitle: string): Promise<boolean> {
  const [rows] = await batchGetValues([`${sheetTitle}!A1:Z1000`]);
  if (!rows || rows.length === 0) {
    return true;
  }
  return !rows.some((row) =>
    row.some((cell) => cell !== undefined && cell !== null && String(cell).trim().length > 0),
  );
}

/** Writes exact Row 1 headers across all 6 worksheets in a single batchUpdate. */
export async function writeAllSheetHeaders(sheetNames: ReadonlyArray<SheetName>): Promise<void> {
  const data = sheetNames.map((title) => ({
    range: `${title}!A1`,
    values: [[...SHEET_HEADERS[title]]],
  }));
  await batchUpdateRanges(data);
}

/** Name of Google Sheets' default blank starter tab handled safely during setup. */
export const DEFAULT_EMPTY_SHEET_TITLE = 'Sheet1';
