import { formatInrText } from '@/lib/money';
import { normalizePhone } from '@/lib/sanitize';

/**
 * WhatsApp click-to-chat (wa.me) deep-link builder (FR-DISP-04, Option A).
 * Plain text, zero emojis. Operator reviews and presses Send in their own WhatsApp session.
 */

export interface WhatsAppMessageParams {
  customerName: string;
  shopName: string;
  invoiceNo: string;
  grandTotal: number;
  pdfUrl: string;
}

/**
 * Checks whether an invoice PDF URL is a Phase 4 development placeholder.
 */
export function isPlaceholderPdfUrl(pdfUrl: string): boolean {
  const trimmed = pdfUrl.trim().toLowerCase();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.hostname === 'example.invalid';
  } catch {
    return true;
  }
}

/**
 * Builds the plain-text, emoji-free WhatsApp message body per FR-DISP-04.
 */
export function buildWhatsAppMessage(params: WhatsAppMessageParams): string {
  return [
    `Dear ${params.customerName.trim()},`,
    `Thank you for shopping at ${params.shopName.trim()}.`,
    `Invoice: ${params.invoiceNo.trim()}`,
    `Amount: ${formatInrText(params.grandTotal)}`,
    `Download your invoice: ${params.pdfUrl.trim()}`,
  ].join('\n');
}

/**
 * Sanitises a phone number (strips spaces, dashes, leading '+'; prepends defaultCountryCode
 * for 10-digit Indian numbers) and builds the full https://wa.me/<digits>?text=<encoded> URL.
 */
export function buildWhatsAppUrl(
  rawPhone: string,
  params: WhatsAppMessageParams,
  defaultCountryCode = '91',
): string | null {
  const normalized = normalizePhone(rawPhone, defaultCountryCode);
  if (!normalized.valid) {
    return null;
  }
  const message = buildWhatsAppMessage(params);
  return `https://wa.me/${normalized.waDigits}?text=${encodeURIComponent(message)}`;
}
