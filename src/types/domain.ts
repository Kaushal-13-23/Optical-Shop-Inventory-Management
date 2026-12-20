export type UserRole = 'SUPER_ADMIN' | 'ADMIN';
export type UserStatus = 'ACTIVE' | 'DISABLED';
export type ItemStatus = 'ACTIVE' | 'ARCHIVED';
export type StockLogReason = 'SALE' | 'RESTOCK' | 'ADJUSTMENT';
export type ItemCategory = 'LENS' | 'FRAME';
export type InvoicePaperSize = 'A4' | 'A5';

export interface UserRecord {
  user_id: string;
  username: string;
  password_hash: string;
  role: UserRole;
  status: UserStatus;
}

/** Public projection omitting password_hash (NFR-SEC-02). */
export type SafeUser = Omit<UserRecord, 'password_hash'>;

export interface LensRecord {
  sku_code: string;
  variety: string;
  spec_index: string;
  unit_price: number;
  stock_qty: number;
  min_alert: number;
  status: ItemStatus;
  updated_at: string;
}

export interface FrameTypeRecord {
  type_id: string;
  type_name: string;
  created_by: string;
  created_at: string;
}

export interface FrameRecord {
  sku_code: string;
  type_id: string;
  model_name: string;
  color_size: string;
  unit_price: number;
  stock_qty: number;
  min_alert: number;
  status: ItemStatus;
  updated_at: string;
}

export interface InvoiceLineItem {
  sku_code: string;
  name: string;
  category: ItemCategory;
  qty: number;
  unit_price: number;
  line_total: number;
}

export interface InvoiceRecord {
  invoice_no: string;
  date_time: string;
  customer_name: string;
  customer_phone: string;
  customer_email: string;
  items_json: string;
  subtotal: number;
  discount: number;
  grand_total: number;
  billed_by: string;
  pdf_url: string;
}

export interface StockLogRecord {
  log_id: string;
  timestamp: string;
  sku_code: string;
  delta_qty: number;
  reason: StockLogReason;
  reference_id: string;
  performed_by: string;
}

/**
 * Standard lens varieties required out of the box (FR-LENS-01, DEP-02).
 * Super Admin can add custom varieties at runtime (FR-LENS-02).
 */
export const STANDARD_LENS_VARIETIES = [
  'ARC',
  'Green-Tint',
  'Blue-Cut',
  'Photochromic',
  'High-Index',
  'Polycarbonate',
  'Progressive',
] as const;
