import crypto from 'node:crypto';
import { del, put } from '@vercel/blob';
import { serviceUnavailable } from '@/lib/errors';

/**
 * Vercel Blob storage helpers for invoice PDFs (FR-DISP-02, NFR-SEC-04).
 * Uses @vercel/blob v3 where addRandomSuffix and allowOverwrite default to false,
 * so we embed a cryptographically random 128-bit hex token directly in the pathname.
 */

function getBlobToken(): string {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token || token.trim().length === 0) {
    throw serviceUnavailable('BLOB_READ_WRITE_TOKEN is not configured.');
  }
  return token;
}

export function buildInvoiceBlobPath(invoiceNo: string, tokenHex?: string): string {
  const safeInvoiceNo = invoiceNo.replace(/[^A-Za-z0-9_-]/g, '');
  const randomToken = tokenHex ?? crypto.randomBytes(16).toString('hex');
  return `invoices/${safeInvoiceNo}-${randomToken}.pdf`;
}

/**
 * Uploads invoice PDF bytes to Vercel Blob with a random unguessable token suffix.
 */
export async function uploadInvoicePdf(bytes: Uint8Array, invoiceNo: string): Promise<string> {
  const token = getBlobToken();
  const pathname = buildInvoiceBlobPath(invoiceNo);
  const result = await put(pathname, Buffer.from(bytes), {
    access: 'public',
    addRandomSuffix: false,
    allowOverwrite: false,
    contentType: 'application/pdf',
    token,
  });
  return result.url;
}

/**
 * Deletes an invoice PDF from Vercel Blob during transaction rollback or collision retry.
 */
export async function deleteInvoicePdf(pdfUrl: string): Promise<void> {
  if (!pdfUrl || pdfUrl.includes('example.invalid')) {
    return;
  }
  const token = getBlobToken();
  await del(pdfUrl, { token });
}
