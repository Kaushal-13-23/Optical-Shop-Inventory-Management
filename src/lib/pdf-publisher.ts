import { getAppEnv } from '@/lib/env';
import { serviceUnavailable } from '@/lib/errors';
import type { InvoiceLineItem } from '@/types/domain';

export interface PublishableInvoiceData {
  invoice_no: string;
  date_time: string;
  customer_name: string;
  customer_phone: string;
  customer_email: string;
  items: InvoiceLineItem[];
  subtotal: number;
  discount: number;
  grand_total: number;
  billed_by: string;
}

/**
 * Injectable PDF generation & storage contract for SRS Section 7.
 * Phase 5 swaps in the real pdf-lib + Vercel Blob implementation.
 */
export interface PdfPublisher {
  readonly isPlaceholder?: boolean;
  generate(invoice: PublishableInvoiceData): Promise<Uint8Array>;
  upload(bytes: Uint8Array, invoiceNo: string): Promise<string>;
  delete(pdfUrl: string): Promise<void>;
}

/**
 * DEVELOPMENT-ONLY placeholder publisher (Phase 4).
 * Refused whenever APP_ENV=production so fake URLs can never reach customers.
 */
export const devPlaceholderPdfPublisher: PdfPublisher = {
  isPlaceholder: true,
  async generate(invoice: PublishableInvoiceData): Promise<Uint8Array> {
    return new TextEncoder().encode(`DEV_PLACEHOLDER_INVOICE:${invoice.invoice_no}`);
  },
  async upload(_bytes: Uint8Array, invoiceNo: string): Promise<string> {
    return `https://example.invalid/dev-invoices/${encodeURIComponent(invoiceNo)}.pdf`;
  },
  async delete(): Promise<void> {
    // No-op in development placeholder.
  },
};

/**
 * Returns the active PdfPublisher.
 * In production, refuses the Phase 4 placeholder with HTTP 503.
 */
export function getDefaultPdfPublisher(): PdfPublisher {
  if (getAppEnv() === 'production') {
    throw serviceUnavailable(
      'Invoice PDF publisher is not configured for production. Complete Phase 5 before billing in production.',
    );
  }
  return devPlaceholderPdfPublisher;
}
