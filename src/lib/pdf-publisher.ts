import { deleteInvoicePdf, uploadInvoicePdf } from '@/lib/blob';
import { getAppEnv } from '@/lib/env';
import { serviceUnavailable } from '@/lib/errors';
import { generateInvoicePdf } from '@/lib/pdf';
import type { InvoiceLineItem } from '@/types/domain';

export interface PublishableInvoiceData {
  invoice_no: string;
  date_time: string;
  customer_name: string;
  customer_phone: string;
  items: InvoiceLineItem[];
  subtotal: number;
  discount: number;
  grand_total: number;
  billed_by: string;
}

/**
 * Injectable PDF generation & storage contract for SRS Section 7.
 */
export interface PdfPublisher {
  readonly isPlaceholder?: boolean;
  generate(invoice: PublishableInvoiceData): Promise<Uint8Array>;
  upload(bytes: Uint8Array, invoiceNo: string): Promise<string>;
  delete(pdfUrl: string): Promise<void>;
}

/**
 * Real production publisher: pdf-lib (Noto Sans rupee glyph) + Vercel Blob (FR-DISP-01, 02).
 */
export const blobPdfPublisher: PdfPublisher = {
  generate: (invoice) => generateInvoicePdf(invoice),
  upload: (bytes, invoiceNo) => uploadInvoicePdf(bytes, invoiceNo),
  delete: (pdfUrl) => deleteInvoicePdf(pdfUrl),
};

/**
 * Test-only placeholder publisher (kept strictly for unit/dev tests).
 * Refused whenever APP_ENV=production.
 */
export const devPlaceholderPdfPublisher: PdfPublisher = {
  isPlaceholder: true,
  async generate(invoice: PublishableInvoiceData): Promise<Uint8Array> {
    if (getAppEnv() === 'production') {
      throw serviceUnavailable('Placeholder PDF publisher is forbidden in production.');
    }
    return new TextEncoder().encode(`DEV_PLACEHOLDER_INVOICE:${invoice.invoice_no}`);
  },
  async upload(_bytes: Uint8Array, invoiceNo: string): Promise<string> {
    if (getAppEnv() === 'production') {
      throw serviceUnavailable('Placeholder PDF publisher is forbidden in production.');
    }
    return `https://example.invalid/dev-invoices/${encodeURIComponent(invoiceNo)}.pdf`;
  },
  async delete(): Promise<void> {
    // No-op for test placeholder.
  },
};

/**
 * Returns the real PdfPublisher for runtime billing transactions (Phase 5).
 */
export function getDefaultPdfPublisher(): PdfPublisher {
  return blobPdfPublisher;
}
