import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const putSpy = vi.fn(async (...args: [string, Buffer, Record<string, unknown>]) => ({
  url: `https://abc.public.blob.vercel-storage.com/${args[0]}`,
}));
const delSpy = vi.fn(async (...args: [string, Record<string, unknown>?]) => {
  void args;
  return undefined;
});

vi.mock('@vercel/blob', () => ({
  put: (pathname: string, body: Buffer, options: Record<string, unknown>) =>
    putSpy(pathname, body, options),
  del: (url: string, options?: Record<string, unknown>) => delSpy(url, options),
}));

import { buildInvoiceBlobPath, deleteInvoicePdf, uploadInvoicePdf } from '@/lib/blob';
import { generateInvoicePdf, type PdfShopBranding } from '@/lib/pdf';
import { buildWhatsAppMessage, buildWhatsAppUrl, isPlaceholderPdfUrl } from '@/lib/whatsapp';
import type { PublishableInvoiceData } from '@/lib/pdf-publisher';

const SAMPLE_BRANDING: PdfShopBranding = {
  shopName: 'Precision Optical House',
  shopAddress: '42 MG Road, Suite 3, Indiranagar, Bengaluru, Karnataka - 560038',
  shopPhone: '+91 98765 43210',
  footerNote: 'Thank you for your business. Exchange within 7 days with original bill.',
  paperSize: 'A4',
};

function makeInvoice(itemCount = 2): PublishableInvoiceData {
  const items = Array.from({ length: itemCount }, (_, i) => ({
    sku_code: `LNS-TEST-${String(i + 1).padStart(3, '0')}`,
    name: `Blue-Cut High-Index Anti-Fatigue Optical Lens Variant ${i + 1} with extended description for wrapping`,
    category: (i % 2 === 0 ? 'LENS' : 'FRAME') as 'LENS' | 'FRAME',
    qty: 1,
    unit_price: 1250,
    line_total: 1250,
  }));
  const subtotal = itemCount * 1250;
  return {
    invoice_no: 'INV-202612-0042',
    date_time: '2026-12-20T14:30:00+05:30',
    customer_name: 'Ananya Deshmukh',
    customer_phone: '9876543210',
    items,
    subtotal,
    discount: 250,
    grand_total: subtotal - 250,
    billed_by: 'staff',
  };
}

function extractPageContentStreams(doc: PDFDocument): string {
  const chunks: string[] = [];
  for (const page of doc.getPages()) {
    const contents = page.node.get(PDFName.of('Contents'));
    if (contents instanceof PDFRawStream) {
      try {
        chunks.push(zlib.inflateSync(Buffer.from(contents.contents)).toString('utf8'));
      } catch {
        chunks.push(Buffer.from(contents.contents).toString('utf8'));
      }
    }
  }
  return chunks.join('\n');
}

describe('WhatsApp deep link builder (FR-DISP-04)', () => {
  it('sanitises phone numbers and builds emoji-free wa.me URL with required fields', () => {
    const pdfUrl = 'https://store.public.blob.vercel-storage.com/invoices/INV-202612-0042-a1b2.pdf';
    const message = buildWhatsAppMessage({
      customerName: 'Ananya Deshmukh',
      shopName: 'Precision Optical House',
      invoiceNo: 'INV-202612-0042',
      grandTotal: 4500,
      pdfUrl,
    });

    expect(message).toContain('Ananya Deshmukh');
    expect(message).toContain('Precision Optical House');
    expect(message).toContain('INV-202612-0042');
    expect(message).toContain('INR 4,500.00');
    expect(message).toContain(pdfUrl);
    expect(/\p{Extended_Pictographic}/u.test(message)).toBe(false);

    const url = buildWhatsAppUrl('+91 98765-43210', {
      customerName: 'Ananya Deshmukh',
      shopName: 'Precision Optical House',
      invoiceNo: 'INV-202612-0042',
      grandTotal: 4500,
      pdfUrl,
    });
    expect(url).not.toBeNull();
    expect(url!.startsWith('https://wa.me/919876543210?text=')).toBe(true);
    expect(decodeURIComponent(url!.split('?text=')[1] ?? '')).toBe(message);
  });

  it('prepends 91 to 10-digit Indian numbers and returns null on invalid phones', () => {
    const params = {
      customerName: 'Test',
      shopName: 'Shop',
      invoiceNo: 'INV-202612-0001',
      grandTotal: 100,
      pdfUrl: 'https://blob.vercel-storage.com/invoices/INV-202612-0001-tok.pdf',
    };
    const url = buildWhatsAppUrl('9876543210', params, '91');
    expect(url!.startsWith('https://wa.me/919876543210?text=')).toBe(true);
    expect(buildWhatsAppUrl('12345', params)).toBeNull();
  });

  it('identifies placeholder URLs cleanly', () => {
    expect(isPlaceholderPdfUrl('https://example.invalid/dev-invoices/INV-202612-0001.pdf')).toBe(
      true,
    );
    expect(isPlaceholderPdfUrl('')).toBe(true);
    expect(
      isPlaceholderPdfUrl(
        'https://store.public.blob.vercel-storage.com/invoices/INV-202612-0001-abc.pdf',
      ),
    ).toBe(false);
  });
});

describe('PDF generator & Vercel Blob helpers (FR-DISP-01, 02, NFR-PERF-03, NFR-SEC-04)', () => {
  beforeEach(() => {
    process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_test_token';
    putSpy.mockClear();
    delSpy.mockClear();
  });

  it('bundles Noto Sans TTF containing the Indian rupee glyph U+20B9', () => {
    for (const file of ['NotoSans-Regular.ttf', 'NotoSans-Bold.ttf']) {
      const fontBytes = fs.readFileSync(path.resolve(process.cwd(), 'assets', 'fonts', file));
      const font = fontkit.create(fontBytes);
      expect(font.hasGlyphForCodePoint(0x20b9)).toBe(true);
    }
  });

  it('generates A4 and A5 PDFs quickly (< 3s) without GST/tax terms', async () => {
    const start = performance.now();
    const a4Bytes = await generateInvoicePdf(makeInvoice(2), {
      ...SAMPLE_BRANDING,
      paperSize: 'A4',
    });
    const elapsedMs = performance.now() - start;
    console.log(`PDF_A4_RENDER_MS=${elapsedMs.toFixed(1)} BYTES=${a4Bytes.byteLength}`);

    expect(elapsedMs).toBeLessThan(3000);
    const a4Doc = await PDFDocument.load(a4Bytes);
    expect(a4Doc.getPageCount()).toBe(1);
    const a4Size = a4Doc.getPage(0).getSize();
    expect(a4Size.width).toBeCloseTo(595.28, 1);
    expect(a4Size.height).toBeCloseTo(841.89, 1);

    const a5Bytes = await generateInvoicePdf(makeInvoice(2), {
      ...SAMPLE_BRANDING,
      paperSize: 'A5',
    });
    const a5Doc = await PDFDocument.load(a5Bytes);
    const a5Size = a5Doc.getPage(0).getSize();
    expect(a5Size.width).toBeCloseTo(419.53, 1);
    expect(a5Size.height).toBeCloseTo(595.28, 1);

    // Check decompressed PDF page content streams & renderer source for GST/tax terms
    const pdfSource = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/pdf.ts'), 'utf8');
    const codeOnly = pdfSource.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    expect(/\bgst(in)?\b|\bcgst\b|\bsgst\b|\bigst\b/i.test(codeOnly)).toBe(false);
    const contentStreams = extractPageContentStreams(a4Doc);
    expect(/\bgst(in)?\b|\bcgst\b|\bsgst\b|\bigst\b/i.test(contentStreams)).toBe(false);

    // Verify rupee glyph U+20B9 survives font subsetting via embedded ToUnicode CMaps
    let hasRupeeToUnicode = false;
    let decodedRupeeSamples = 0;
    for (const [, obj] of a4Doc.context.enumerateIndirectObjects()) {
      if (obj instanceof PDFRawStream) {
        try {
          const text = zlib.inflateSync(Buffer.from(obj.contents)).toString('latin1');
          const matches = text.match(/<20B9>/gi);
          if (matches && matches.length > 0) {
            hasRupeeToUnicode = true;
            decodedRupeeSamples += matches.length;
          }
        } catch {
          // Skip non-FlateDecode streams
        }
      }
    }
    console.log(
      `PDF_SUBSET_RUPEE_CMAP=${hasRupeeToUnicode} CMAP_OCCURRENCES=${decodedRupeeSamples}`,
    );
    expect(hasRupeeToUnicode).toBe(true);
  });

  it('paginates long item lists across multiple pages cleanly', async () => {
    const bytes = await generateInvoicePdf(makeInvoice(35), {
      ...SAMPLE_BRANDING,
      paperSize: 'A5',
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThan(1);
  });

  it('generates unguessable random-token blob paths, uploads, and deletes on rollback', async () => {
    const p1 = buildInvoiceBlobPath('INV-202612-0042');
    const p2 = buildInvoiceBlobPath('INV-202612-0042');
    expect(p1).toMatch(/^invoices\/INV-202612-0042-[0-9a-f]{32}\.pdf$/);
    expect(p1).not.toBe(p2);

    const url = await uploadInvoicePdf(new Uint8Array([1, 2, 3]), 'INV-202612-0042');
    expect(putSpy).toHaveBeenCalledTimes(1);
    expect(putSpy.mock.calls[0]?.[2]).toMatchObject({
      access: 'public',
      addRandomSuffix: false,
      allowOverwrite: false,
      contentType: 'application/pdf',
    });

    await deleteInvoicePdf(url);
    expect(delSpy).toHaveBeenCalledTimes(1);
    expect(delSpy.mock.calls[0]?.[0]).toBe(url);

    // Never calls Blob API to delete placeholder URLs
    await deleteInvoicePdf('https://example.invalid/dev-invoices/INV-1.pdf');
    expect(delSpy).toHaveBeenCalledTimes(1);
  });
});
