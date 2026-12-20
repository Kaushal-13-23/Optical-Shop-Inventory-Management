import crypto from 'node:crypto';
import { invalidateDashboardCache } from '@/lib/dashboard-cache';
import { nowIstIso, toIstDateKey, toIstYearMonthCompact } from '@/lib/dates';
import { getAppEnv } from '@/lib/env';
import { badRequest, conflict, serviceUnavailable, upstreamError } from '@/lib/errors';
import { computeInvoiceTotals, fromPaise, toPaise } from '@/lib/money';
import { getDefaultPdfPublisher, type PdfPublisher } from '@/lib/pdf-publisher';
import { normalizePhone, normalizeSku } from '@/lib/sanitize';
import {
  appendInvoice,
  appendStockLogs,
  batchUpdateStockCells,
  listInvoices,
  readBillingBundle,
  readCatalogBundle,
  readStockQuantities,
} from '@/lib/sheets';
import type { CreateInvoiceInput, InvoiceLineRequest } from '@/lib/validators';
import type {
  FrameRecord,
  FrameTypeRecord,
  InvoiceLineItem,
  InvoiceRecord,
  ItemCategory,
  LensRecord,
  StockLogRecord,
} from '@/types/domain';

const MAX_INVOICE_NO_RETRIES = 3;
const MAX_STOCK_LOG_RETRIES = 3;

export interface CatalogItem {
  sku_code: string;
  category: ItemCategory;
  name: string;
  unit_price: number;
  stock_qty: number;
}

export interface PriceChangeNotice {
  sku_code: string;
  expected_unit_price: number;
  current_unit_price: number;
}

export interface MergedLineRequest {
  sku_code: string;
  qty: number;
  expected_unit_price?: number;
}

export interface FinalizeInvoiceResult {
  invoice: InvoiceRecord;
  items: InvoiceLineItem[];
  stock_log_warning: boolean;
}

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested in tests/billing-utils.test.ts)
// ---------------------------------------------------------------------------

/**
 * Generates the next monthly sequential invoice number in IST (FR-BILL-05, Schema 3.5).
 * Format: INV-YYYYMM-0001
 */
export function nextInvoiceNumber(
  existingInvoiceNos: ReadonlyArray<string>,
  now: Date = new Date(),
): string {
  const ym = toIstYearMonthCompact(now);
  const prefix = `INV-${ym}-`;
  const re = new RegExp(`^INV-${ym}-(\\d+)$`);
  let maxSeq = 0;
  for (const raw of existingInvoiceNos) {
    const match = re.exec(raw.trim());
    if (match?.[1]) {
      const seq = Number.parseInt(match[1], 10);
      if (Number.isFinite(seq) && seq > maxSeq) {
        maxSeq = seq;
      }
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
}

/**
 * Builds unified ACTIVE-only catalog items for billing lookup (FR-BILL-02, DR-02).
 */
export function buildActiveCatalog(
  lenses: ReadonlyArray<LensRecord>,
  frameTypes: ReadonlyArray<FrameTypeRecord>,
  frames: ReadonlyArray<FrameRecord>,
): CatalogItem[] {
  const typeNameById = new Map<string, string>(frameTypes.map((ft) => [ft.type_id, ft.type_name]));
  const items: CatalogItem[] = [];

  for (const lens of lenses) {
    if (lens.status !== 'ACTIVE') continue;
    items.push({
      sku_code: normalizeSku(lens.sku_code),
      category: 'LENS',
      name: lens.spec_index ? `${lens.variety} ${lens.spec_index}` : lens.variety,
      unit_price: lens.unit_price,
      stock_qty: lens.stock_qty,
    });
  }

  for (const frame of frames) {
    if (frame.status !== 'ACTIVE') continue;
    const typeName = typeNameById.get(frame.type_id) ?? 'Frame';
    const base = `${typeName} ${frame.model_name}`;
    items.push({
      sku_code: normalizeSku(frame.sku_code),
      category: 'FRAME',
      name: frame.color_size ? `${base} (${frame.color_size})` : base,
      unit_price: frame.unit_price,
      stock_qty: frame.stock_qty,
    });
  }

  return items.sort((a, b) => a.sku_code.localeCompare(b.sku_code));
}

/**
 * Merges duplicate SKU lines cleanly (summing quantities) so oversell checks cannot be bypassed.
 */
export function mergeRequestedLines(lines: ReadonlyArray<InvoiceLineRequest>): MergedLineRequest[] {
  const bySku = new Map<string, MergedLineRequest>();
  for (const line of lines) {
    const sku = normalizeSku(line.sku_code);
    const existing = bySku.get(sku);
    if (existing) {
      existing.qty += line.qty;
      if (line.expected_unit_price !== undefined) {
        existing.expected_unit_price = line.expected_unit_price;
      }
    } else {
      bySku.set(sku, {
        sku_code: sku,
        qty: line.qty,
        expected_unit_price: line.expected_unit_price,
      });
    }
  }
  return Array.from(bySku.values());
}

/**
 * Detects if any client-observed unit price differs from the authoritative server catalog (FR-BILL-06).
 */
export function detectPriceChanges(
  mergedLines: ReadonlyArray<MergedLineRequest>,
  catalogBySku: ReadonlyMap<string, CatalogItem>,
): PriceChangeNotice[] {
  const changes: PriceChangeNotice[] = [];
  for (const line of mergedLines) {
    if (line.expected_unit_price === undefined) continue;
    const current = catalogBySku.get(line.sku_code);
    if (!current) continue;
    if (toPaise(line.expected_unit_price) !== toPaise(current.unit_price)) {
      changes.push({
        sku_code: line.sku_code,
        expected_unit_price:
          current.unit_price === line.expected_unit_price
            ? current.unit_price
            : line.expected_unit_price,
        current_unit_price: current.unit_price,
      });
    }
  }
  return changes;
}

/**
 * Filters, sorts (newest first), and paginates invoices (FR-HIST-01, API GET /api/invoices).
 */
export function filterAndPaginateInvoices(
  invoices: ReadonlyArray<InvoiceRecord>,
  filters: {
    search?: string;
    fromDate?: string; // YYYY-MM-DD (IST)
    toDate?: string; // YYYY-MM-DD (IST)
    page?: number;
    pageSize?: number;
  },
): {
  invoices: InvoiceRecord[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
} {
  const searchLower = filters.search?.trim().toLowerCase() ?? '';
  const fromKey = filters.fromDate?.trim() ?? '';
  const toKey = filters.toDate?.trim() ?? '';
  const pageSize = Math.min(Math.max(filters.pageSize ?? 20, 1), 100);

  const filtered = invoices
    .filter((inv) => {
      if (searchLower) {
        const hit =
          inv.invoice_no.toLowerCase().includes(searchLower) ||
          inv.customer_name.toLowerCase().includes(searchLower) ||
          inv.customer_phone.toLowerCase().includes(searchLower);
        if (!hit) return false;
      }
      if (fromKey || toKey) {
        const parsed = new Date(inv.date_time);
        if (Number.isNaN(parsed.getTime())) return false;
        const dateKey = toIstDateKey(parsed);
        if (fromKey && dateKey < fromKey) return false;
        if (toKey && dateKey > toKey) return false;
      }
      return true;
    })
    .sort(
      (a, b) => b.date_time.localeCompare(a.date_time) || b.invoice_no.localeCompare(a.invoice_no),
    );

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(filters.page ?? 1, 1), totalPages);
  const start = (page - 1) * pageSize;
  const slice = filtered.slice(start, start + pageSize);

  return { invoices: slice, total, page, pageSize, totalPages };
}

// ---------------------------------------------------------------------------
// Catalog & Invoice queries
// ---------------------------------------------------------------------------

export async function getActiveCatalog(): Promise<CatalogItem[]> {
  const bundle = await readCatalogBundle();
  return buildActiveCatalog(
    bundle.lenses.map((r) => r.data),
    bundle.frameTypes.map((r) => r.data),
    bundle.frames.map((r) => r.data),
  );
}

export async function lookupActiveSku(rawSku: string): Promise<CatalogItem | null> {
  const sku = normalizeSku(rawSku);
  const catalog = await getActiveCatalog();
  return catalog.find((item) => item.sku_code === sku) ?? null;
}

export async function queryInvoices(filters: {
  search?: string;
  fromDate?: string;
  toDate?: string;
  page?: number;
  pageSize?: number;
}) {
  const rows = await listInvoices();
  return filterAndPaginateInvoices(
    rows.map((r) => r.data),
    filters,
  );
}

// ---------------------------------------------------------------------------
// SRS Section 7: Compensating Billing Transaction (FR-BILL-05, NFR-REL-01)
// ---------------------------------------------------------------------------

async function safeDeleteBlob(publisher: PdfPublisher, pdfUrl: string): Promise<void> {
  try {
    await publisher.delete(pdfUrl);
  } catch (err) {
    console.error(
      'CRITICAL: Failed to delete superseded/rolled-back PDF blob:',
      pdfUrl,
      err instanceof Error ? err.message : 'Unknown error',
    );
  }
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function finalizeInvoice(
  input: CreateInvoiceInput,
  billedBy: string,
  options?: {
    publisher?: PdfPublisher;
    now?: Date;
    defaultCountryCode?: string;
  },
): Promise<FinalizeInvoiceResult> {
  // Refuse placeholder publisher in production BEFORE reading/writing Sheets.
  const publisher = options?.publisher ?? getDefaultPdfPublisher();
  if (publisher.isPlaceholder && getAppEnv() === 'production') {
    throw serviceUnavailable('Placeholder PDF publisher is forbidden in production.');
  }
  const now = options?.now ?? new Date();
  const defaultCountryCode =
    options?.defaultCountryCode ?? process.env.DEFAULT_COUNTRY_CODE ?? '91';

  // Validate & normalize phone (FR-BILL-01, A-02)
  const phoneResult = normalizePhone(input.customer_phone, defaultCountryCode);
  if (!phoneResult.valid) {
    throw badRequest(phoneResult.error ?? 'Invalid customer mobile number', {
      fields: { customer_phone: phoneResult.error ?? 'Invalid customer mobile number' },
    });
  }

  // Step 1: Validate & read Lens_Catalog, Frame_Types, Frame_Inventory, Invoices in ONE batchGet.
  // Never reads dashboard cache (NFR-PERF-04).
  const bundle = await readBillingBundle();
  const catalog = buildActiveCatalog(
    bundle.lenses.map((r) => r.data),
    bundle.frameTypes.map((r) => r.data),
    bundle.frames.map((r) => r.data),
  );
  const catalogBySku = new Map(catalog.map((c) => [c.sku_code, c]));

  const lensRowBySku = new Map(bundle.lenses.map((r) => [normalizeSku(r.data.sku_code), r]));
  const frameRowBySku = new Map(bundle.frames.map((r) => [normalizeSku(r.data.sku_code), r]));

  // Step 2: Re-verify every SKU is ACTIVE with stock_qty >= requested qty; use server-side prices.
  const mergedLines = mergeRequestedLines(input.items);
  const stockIssues: string[] = [];

  for (const line of mergedLines) {
    const item = catalogBySku.get(line.sku_code);
    if (!item) {
      stockIssues.push(`${line.sku_code}: SKU not found or archived`);
      continue;
    }
    if (item.stock_qty < line.qty) {
      stockIssues.push(
        `${line.sku_code}: insufficient stock (available ${item.stock_qty}, requested ${line.qty})`,
      );
    }
  }

  if (stockIssues.length > 0) {
    throw conflict('One or more items cannot be billed', { issues: stockIssues });
  }

  // FR-BILL-06: detect client price mismatch so operator can confirm updated prices.
  const priceChanges = detectPriceChanges(mergedLines, catalogBySku);
  if (priceChanges.length > 0) {
    throw conflict('One or more catalog prices have changed. Review and confirm to continue.', {
      price_changes: priceChanges,
    });
  }

  // Step 3: Compute totals in integer paise using server-side catalog prices only.
  const pricedLines = mergedLines.map((line) => {
    const item = catalogBySku.get(line.sku_code)!;
    return { item, qty: line.qty };
  });

  let totals;
  try {
    totals = computeInvoiceTotals(
      pricedLines.map((l) => ({ qty: l.qty, unitPrice: l.item.unit_price })),
      input.discount,
    );
  } catch (err) {
    throw badRequest(err instanceof Error ? err.message : 'Invalid totals or discount', {
      fields: { discount: err instanceof Error ? err.message : 'Invalid discount' },
    });
  }

  const invoiceItems: InvoiceLineItem[] = pricedLines.map((l, idx) => ({
    sku_code: l.item.sku_code,
    name: l.item.name,
    category: l.item.category,
    qty: l.qty,
    unit_price: l.item.unit_price,
    line_total: fromPaise(totals.lineTotalsPaise[idx] ?? 0),
  }));

  const dateTime = nowIstIso(now);
  let knownInvoiceNos = bundle.invoices.map((r) => r.data.invoice_no);
  let invoiceNo = nextInvoiceNumber(knownInvoiceNos, now);

  // Step 4: Generate PDF in memory & upload -> pdf_url (502 on failure, nothing written).
  let pdfUrl = '';
  try {
    const bytes = await publisher.generate({
      invoice_no: invoiceNo,
      date_time: dateTime,
      customer_name: input.customer_name.trim(),
      customer_phone: phoneResult.stored,
      items: invoiceItems,
      subtotal: totals.subtotal,
      discount: totals.discount,
      grand_total: totals.grandTotal,
      billed_by: billedBy,
    });
    pdfUrl = await publisher.upload(bytes, invoiceNo);
  } catch (err) {
    console.error('Invoice PDF generation/upload failed:', err instanceof Error ? err.message : '');
    throw upstreamError('Failed to generate or store invoice PDF. Nothing was charged.');
  }

  // Prepare atomic stock update targets & rollback snapshot
  const stockTargets = pricedLines.map(({ item, qty }) => {
    if (item.category === 'LENS') {
      const row = lensRowBySku.get(item.sku_code)!;
      return {
        category: 'LENS' as const,
        sku_code: item.sku_code,
        rowNumber: row.rowNumber,
        expectedQty: row.data.stock_qty,
        previousUpdatedAt: row.data.updated_at,
        nextQty: row.data.stock_qty - qty,
        qty,
      };
    }
    const row = frameRowBySku.get(item.sku_code)!;
    return {
      category: 'FRAME' as const,
      sku_code: item.sku_code,
      rowNumber: row.rowNumber,
      expectedQty: row.data.stock_qty,
      previousUpdatedAt: row.data.updated_at,
      nextQty: row.data.stock_qty - qty,
      qty,
    };
  });

  // Step 5: Re-read affected stock cells immediately before writing (race guard, R-01).
  let liveQuantities: number[];
  try {
    liveQuantities = await readStockQuantities(
      stockTargets.map((t) => ({ category: t.category, rowNumber: t.rowNumber })),
    );
  } catch (err) {
    await safeDeleteBlob(publisher, pdfUrl);
    throw err;
  }

  const changedSkus: string[] = [];
  for (let i = 0; i < stockTargets.length; i++) {
    const target = stockTargets[i]!;
    const liveQty = liveQuantities[i];
    if (liveQty !== target.expectedQty || liveQty - target.qty < 0) {
      changedSkus.push(
        `${target.sku_code}: stock changed while billing (now ${liveQty ?? 'unknown'}, need ${target.qty})`,
      );
    }
  }
  if (changedSkus.length > 0) {
    await safeDeleteBlob(publisher, pdfUrl);
    throw conflict('Stock changed during checkout. Please review availability and try again.', {
      issues: changedSkus,
    });
  }

  // Execute ONE atomic batchUpdate for all affected stock rows + updated_at
  try {
    await batchUpdateStockCells(
      stockTargets.map((t) => ({
        category: t.category,
        rowNumber: t.rowNumber,
        stockQty: t.nextQty,
        updatedAt: dateTime,
      })),
    );
  } catch (err) {
    await safeDeleteBlob(publisher, pdfUrl);
    throw err;
  }

  const restoreStock = async () => {
    try {
      await batchUpdateStockCells(
        stockTargets.map((t) => ({
          category: t.category,
          rowNumber: t.rowNumber,
          stockQty: t.expectedQty,
          updatedAt: t.previousUpdatedAt,
        })),
      );
    } catch (restoreErr) {
      console.error(
        'CRITICAL: Failed to restore stock during rollback for',
        invoiceNo,
        restoreErr instanceof Error ? restoreErr.message : 'Unknown error',
      );
    }
  };

  // Step 6: Append Invoices row with duplicate invoice_no check & up to 3 retries.
  // On collision, regenerate & re-upload PDF with the new number and delete the superseded blob.
  let finalInvoice: InvoiceRecord | null = null;
  let appended = false;

  try {
    for (let attempt = 0; attempt <= MAX_INVOICE_NO_RETRIES; attempt++) {
      const freshInvoices = await listInvoices();
      knownInvoiceNos = freshInvoices.map((r) => r.data.invoice_no);

      if (knownInvoiceNos.includes(invoiceNo)) {
        if (attempt === MAX_INVOICE_NO_RETRIES) {
          throw new Error('Exhausted invoice_no collision retries');
        }
        const supersededUrl = pdfUrl;
        invoiceNo = nextInvoiceNumber(knownInvoiceNos, now);
        const bytes = await publisher.generate({
          invoice_no: invoiceNo,
          date_time: dateTime,
          customer_name: input.customer_name.trim(),
          customer_phone: phoneResult.stored,
          items: invoiceItems,
          subtotal: totals.subtotal,
          discount: totals.discount,
          grand_total: totals.grandTotal,
          billed_by: billedBy,
        });
        const newUrl = await publisher.upload(bytes, invoiceNo);
        pdfUrl = newUrl;
        await safeDeleteBlob(publisher, supersededUrl);
        continue;
      }

      const candidate: InvoiceRecord = {
        invoice_no: invoiceNo,
        date_time: dateTime,
        customer_name: input.customer_name.trim(),
        customer_phone: phoneResult.stored,
        // Retained as empty string to preserve SRS Section 3.5 worksheet schema.
        customer_email: '',
        items_json: JSON.stringify(invoiceItems),
        subtotal: totals.subtotal,
        discount: totals.discount,
        grand_total: totals.grandTotal,
        billed_by: billedBy,
        pdf_url: pdfUrl,
      };

      await appendInvoice(candidate);
      finalInvoice = candidate;
      appended = true;
      break;
    }

    if (!appended || !finalInvoice) {
      throw new Error('Failed to record invoice');
    }
  } catch (err) {
    await restoreStock();
    await safeDeleteBlob(publisher, pdfUrl);
    throw err;
  }

  // Step 7: Append SALE rows to Stock_Logs (retry; on persistent failure keep invoice & log for reconciliation).
  const saleLogs: StockLogRecord[] = stockTargets.map((t) => ({
    log_id: `LOG-${crypto.randomUUID()}`,
    timestamp: dateTime,
    sku_code: t.sku_code,
    delta_qty: -t.qty,
    reason: 'SALE',
    reference_id: finalInvoice.invoice_no,
    performed_by: billedBy,
  }));

  let stockLogWarning = false;
  let logged = false;
  for (let attempt = 0; attempt < MAX_STOCK_LOG_RETRIES; attempt++) {
    try {
      await appendStockLogs(saleLogs);
      logged = true;
      break;
    } catch {
      if (attempt < MAX_STOCK_LOG_RETRIES - 1) {
        await sleep(150 * (attempt + 1));
      }
    }
  }

  if (!logged) {
    stockLogWarning = true;
    // Log strictly non-PII payload for manual reconciliation (Section 7, Step 7).
    console.error(
      'STOCK_LOG_RECONCILIATION_REQUIRED',
      JSON.stringify({
        invoice_no: finalInvoice.invoice_no,
        movements: saleLogs.map((l) => ({
          sku_code: l.sku_code,
          delta_qty: l.delta_qty,
          reason: l.reason,
          performed_by: l.performed_by,
        })),
      }),
    );
  }

  // Invalidate dashboard cache after successful sale
  invalidateDashboardCache();

  // Step 8: Return invoice_no, pdf_url, and totals
  return {
    invoice: finalInvoice,
    items: invoiceItems,
    stock_log_warning: stockLogWarning,
  };
}
