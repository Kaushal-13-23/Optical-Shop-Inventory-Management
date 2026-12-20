import fs from 'node:fs';
import path from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { formatIstDisplay } from '@/lib/dates';
import { getShopConfig } from '@/lib/env';
import { formatInr, formatInrNumber } from '@/lib/money';
import type { PublishableInvoiceData } from '@/lib/pdf-publisher';
import type { InvoicePaperSize } from '@/types/domain';

/**
 * Server-side non-GST invoice PDF renderer using pdf-lib + @pdf-lib/fontkit
 * with bundled OFL Noto Sans TTF fonts (includes rupee glyph U+20B9).
 * Supports A4 and A5 layouts, multi-page item tables, and long text wrapping
 * (FR-DISP-01, NFR-COM-02). Zero GST/tax text and zero emojis.
 */

export interface PdfShopBranding {
  shopName: string;
  shopAddress: string;
  shopPhone: string;
  footerNote: string;
  paperSize: InvoicePaperSize;
}

const PAGE_DIMENSIONS: Record<InvoicePaperSize, [number, number]> = {
  A4: [595.28, 841.89],
  A5: [419.53, 595.28],
};

// ERP palette (SRS Section 5.1)
const COLOR_INK = rgb(15 / 255, 23 / 255, 42 / 255); // #0F172A
const COLOR_MUTED = rgb(71 / 255, 85 / 255, 105 / 255); // #475569
const COLOR_ACCENT = rgb(15 / 255, 118 / 255, 110 / 255); // #0F766E
const COLOR_BORDER = rgb(226 / 255, 232 / 255, 240 / 255); // #E2E8F0
const COLOR_HEADER_BG = rgb(248 / 255, 249 / 255, 250 / 255); // #F8F9FA

// Cache font bytes in memory so subsequent renders avoid disk I/O (NFR-PERF-03).
let cachedRegularBytes: Buffer | null = null;
let cachedBoldBytes: Buffer | null = null;

function loadFontBytes(): { regular: Buffer; bold: Buffer } {
  if (!cachedRegularBytes || !cachedBoldBytes) {
    const fontsDir = path.resolve(process.cwd(), 'assets', 'fonts');
    cachedRegularBytes = fs.readFileSync(path.join(fontsDir, 'NotoSans-Regular.ttf'));
    cachedBoldBytes = fs.readFileSync(path.join(fontsDir, 'NotoSans-Bold.ttf'));
  }
  return { regular: cachedRegularBytes, bold: cachedBoldBytes };
}

/**
 * Wraps a text string into multiple lines fitting within maxWidth.
 * Falls back to character-level breaking for long unbroken tokens.
 */
function wrapText(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const paragraphs = text.replace(/\r/g, '').split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = '';

    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
        current = candidate;
        continue;
      }

      if (current) {
        lines.push(current);
        current = '';
      }

      // Break single oversized token by character
      if (font.widthOfTextAtSize(word, fontSize) > maxWidth) {
        let chunk = '';
        for (const ch of word) {
          const next = chunk + ch;
          if (font.widthOfTextAtSize(next, fontSize) > maxWidth && chunk) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk = next;
          }
        }
        current = chunk;
      } else {
        current = word;
      }
    }

    if (current) {
      lines.push(current);
    }
  }

  return lines.length > 0 ? lines : [''];
}

function drawRightAligned(
  page: PDFPage,
  text: string,
  rightX: number,
  y: number,
  font: PDFFont,
  size: number,
  color = COLOR_INK,
): void {
  const width = font.widthOfTextAtSize(text, size);
  page.drawText(text, { x: rightX - width, y, size, font, color });
}

export async function generateInvoicePdf(
  invoice: PublishableInvoiceData,
  brandingOverride?: PdfShopBranding,
): Promise<Uint8Array> {
  const branding: PdfShopBranding = brandingOverride ?? getShopConfig();
  const [pageWidth, pageHeight] = PAGE_DIMENSIONS[branding.paperSize];
  const isA5 = branding.paperSize === 'A5';

  const marginX = isA5 ? 24 : 36;
  const marginTop = isA5 ? 28 : 36;
  const marginBottom = isA5 ? 30 : 40;
  const contentWidth = pageWidth - marginX * 2;

  const baseSize = isA5 ? 7.5 : 8.5;
  const headerSize = isA5 ? 12 : 15;
  const smallSize = isA5 ? 6.5 : 7.5;
  const lineHeight = isA5 ? 10.5 : 12;

  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);
  pdfDoc.setTitle(`Invoice ${invoice.invoice_no}`);
  pdfDoc.setAuthor(branding.shopName);
  pdfDoc.setSubject('Retail Cash Memo');

  const { regular, bold } = loadFontBytes();
  const fontRegular = await pdfDoc.embedFont(regular, { subset: false });
  const fontBold = await pdfDoc.embedFont(bold, { subset: false });

  // Column widths sum to contentWidth
  const colSkuW = Math.round(contentWidth * (isA5 ? 0.22 : 0.19));
  const colQtyW = Math.round(contentWidth * 0.08);
  const colRateW = Math.round(contentWidth * (isA5 ? 0.16 : 0.15));
  const colAmtW = Math.round(contentWidth * (isA5 ? 0.17 : 0.16));
  const colDescW = contentWidth - colSkuW - colQtyW - colRateW - colAmtW;

  const xSku = marginX;
  const xDesc = xSku + colSkuW;
  const xQtyRight = xDesc + colDescW + colQtyW - 6;
  const xRateRight = xDesc + colDescW + colQtyW + colRateW - 6;
  const xAmtRight = marginX + contentWidth - 6;

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - marginTop;

  const drawTableHeader = () => {
    const rowH = isA5 ? 18 : 20;
    page.drawRectangle({
      x: marginX,
      y: y - rowH,
      width: contentWidth,
      height: rowH,
      color: COLOR_HEADER_BG,
      borderColor: COLOR_BORDER,
      borderWidth: 0.75,
    });
    const textY = y - rowH + (isA5 ? 6 : 6.5);
    page.drawText('SKU', {
      x: xSku + 5,
      y: textY,
      size: smallSize,
      font: fontBold,
      color: COLOR_INK,
    });
    page.drawText('Description', {
      x: xDesc + 4,
      y: textY,
      size: smallSize,
      font: fontBold,
      color: COLOR_INK,
    });
    drawRightAligned(page, 'Qty', xQtyRight, textY, fontBold, smallSize, COLOR_INK);
    drawRightAligned(page, 'Rate (INR)', xRateRight, textY, fontBold, smallSize, COLOR_INK);
    drawRightAligned(page, 'Amount (INR)', xAmtRight, textY, fontBold, smallSize, COLOR_INK);
    y -= rowH;
  };

  const startContinuationPage = () => {
    page = pdfDoc.addPage([pageWidth, pageHeight]);
    y = pageHeight - marginTop;
    page.drawText(`${branding.shopName} - Invoice ${invoice.invoice_no} (continued)`, {
      x: marginX,
      y: y - 10,
      size: smallSize,
      font: fontBold,
      color: COLOR_MUTED,
    });
    y -= 20;
    drawTableHeader();
  };

  // --- First-page header ---
  const shopNameLines = wrapText(branding.shopName, fontBold, headerSize, contentWidth * 0.62);
  let leftY = y;
  for (const line of shopNameLines) {
    leftY -= headerSize + 2;
    page.drawText(line, {
      x: marginX,
      y: leftY,
      size: headerSize,
      font: fontBold,
      color: COLOR_INK,
    });
  }
  const addrLines = wrapText(branding.shopAddress, fontRegular, smallSize, contentWidth * 0.62);
  for (const line of addrLines) {
    leftY -= lineHeight - 1.5;
    page.drawText(line, {
      x: marginX,
      y: leftY,
      size: smallSize,
      font: fontRegular,
      color: COLOR_MUTED,
    });
  }
  leftY -= lineHeight - 1.5;
  page.drawText(`Phone: ${branding.shopPhone}`, {
    x: marginX,
    y: leftY,
    size: smallSize,
    font: fontRegular,
    color: COLOR_MUTED,
  });

  // Right block: Invoice title, number, IST date/time
  let rightY = y - 12;
  drawRightAligned(
    page,
    'RETAIL INVOICE',
    marginX + contentWidth,
    rightY,
    fontBold,
    smallSize,
    COLOR_ACCENT,
  );
  rightY -= isA5 ? 14 : 16;
  drawRightAligned(
    page,
    invoice.invoice_no,
    marginX + contentWidth,
    rightY,
    fontBold,
    isA5 ? 10 : 11.5,
    COLOR_INK,
  );
  rightY -= lineHeight;
  drawRightAligned(
    page,
    `${formatIstDisplay(invoice.date_time)} IST`,
    marginX + contentWidth,
    rightY,
    fontRegular,
    smallSize,
    COLOR_MUTED,
  );

  y = Math.min(leftY, rightY) - 10;
  page.drawLine({
    start: { x: marginX, y },
    end: { x: marginX + contentWidth, y },
    thickness: 1,
    color: COLOR_BORDER,
  });
  y -= 10;

  // Customer info block
  const custBoxTop = y;
  const custNameLines = wrapText(invoice.customer_name, fontBold, baseSize, contentWidth * 0.6);
  const custHeight = Math.max(isA5 ? 30 : 34, 16 + custNameLines.length * lineHeight);
  page.drawRectangle({
    x: marginX,
    y: custBoxTop - custHeight,
    width: contentWidth,
    height: custHeight,
    color: COLOR_HEADER_BG,
    borderColor: COLOR_BORDER,
    borderWidth: 0.75,
  });

  let cy = custBoxTop - 10;
  page.drawText('CUSTOMER', {
    x: marginX + 6,
    y: cy,
    size: smallSize - 0.5,
    font: fontBold,
    color: COLOR_MUTED,
  });
  drawRightAligned(
    page,
    'BILLED BY',
    marginX + contentWidth - 6,
    cy,
    fontBold,
    smallSize - 0.5,
    COLOR_MUTED,
  );
  cy -= lineHeight - 1;
  for (const line of custNameLines) {
    page.drawText(line, {
      x: marginX + 6,
      y: cy,
      size: baseSize,
      font: fontBold,
      color: COLOR_INK,
    });
    cy -= lineHeight - 1;
  }
  page.drawText(`Mobile: ${invoice.customer_phone}`, {
    x: marginX + 6,
    y: cy,
    size: smallSize,
    font: fontRegular,
    color: COLOR_INK,
  });
  drawRightAligned(
    page,
    invoice.billed_by,
    marginX + contentWidth - 6,
    custBoxTop - 19,
    fontRegular,
    smallSize,
    COLOR_INK,
  );

  y = custBoxTop - custHeight - 12;

  // --- Itemised table ---
  drawTableHeader();

  for (const item of invoice.items) {
    const skuLines = wrapText(item.sku_code, fontRegular, smallSize, colSkuW - 8);
    const descLines = wrapText(item.name, fontRegular, baseSize, colDescW - 8);
    const lineCount = Math.max(skuLines.length, descLines.length);
    const rowH = Math.max(isA5 ? 18 : 20, lineCount * lineHeight + 8);

    if (y - rowH < marginBottom + 24) {
      startContinuationPage();
    }

    page.drawRectangle({
      x: marginX,
      y: y - rowH,
      width: contentWidth,
      height: rowH,
      borderColor: COLOR_BORDER,
      borderWidth: 0.5,
    });

    const topTextY = y - 12;
    for (let i = 0; i < skuLines.length; i++) {
      page.drawText(skuLines[i] ?? '', {
        x: xSku + 5,
        y: topTextY - i * lineHeight,
        size: smallSize,
        font: fontRegular,
        color: COLOR_INK,
      });
    }
    for (let i = 0; i < descLines.length; i++) {
      page.drawText(descLines[i] ?? '', {
        x: xDesc + 4,
        y: topTextY - i * lineHeight,
        size: baseSize,
        font: fontRegular,
        color: COLOR_INK,
      });
    }

    drawRightAligned(page, String(item.qty), xQtyRight, topTextY, fontRegular, baseSize, COLOR_INK);
    drawRightAligned(
      page,
      formatInrNumber(item.unit_price),
      xRateRight,
      topTextY,
      fontRegular,
      baseSize,
      COLOR_INK,
    );
    drawRightAligned(
      page,
      formatInrNumber(item.line_total),
      xAmtRight,
      topTextY,
      fontBold,
      baseSize,
      COLOR_INK,
    );

    y -= rowH;
  }

  // --- Totals block ---
  const footerLines = branding.footerNote
    ? wrapText(branding.footerNote, fontRegular, smallSize, contentWidth)
    : [];
  const totalsBlockHeight = isA5 ? 72 : 82;
  const footerHeight = footerLines.length > 0 ? footerLines.length * (lineHeight - 1) + 18 : 16;

  if (y - (totalsBlockHeight + footerHeight) < marginBottom) {
    page = pdfDoc.addPage([pageWidth, pageHeight]);
    y = pageHeight - marginTop;
  }

  y -= 14;
  const boxW = isA5 ? 190 : 220;
  const boxX = marginX + contentWidth - boxW;

  page.drawText('Subtotal', {
    x: boxX + 8,
    y: y - 10,
    size: baseSize,
    font: fontRegular,
    color: COLOR_MUTED,
  });
  drawRightAligned(
    page,
    formatInr(invoice.subtotal),
    boxX + boxW - 8,
    y - 10,
    fontRegular,
    baseSize,
    COLOR_INK,
  );
  y -= isA5 ? 15 : 17;

  page.drawText('Discount', {
    x: boxX + 8,
    y: y - 10,
    size: baseSize,
    font: fontRegular,
    color: COLOR_MUTED,
  });
  drawRightAligned(
    page,
    formatInr(invoice.discount),
    boxX + boxW - 8,
    y - 10,
    fontRegular,
    baseSize,
    COLOR_INK,
  );
  y -= isA5 ? 16 : 18;

  const grandH = isA5 ? 24 : 26;
  page.drawRectangle({
    x: boxX,
    y: y - grandH,
    width: boxW,
    height: grandH,
    color: COLOR_HEADER_BG,
    borderColor: COLOR_INK,
    borderWidth: 0.75,
  });
  page.drawText('Grand Total', {
    x: boxX + 8,
    y: y - grandH + 8,
    size: baseSize + 1,
    font: fontBold,
    color: COLOR_INK,
  });
  drawRightAligned(
    page,
    formatInr(invoice.grand_total),
    boxX + boxW - 8,
    y - grandH + 8,
    fontBold,
    baseSize + 1.5,
    COLOR_INK,
  );
  y -= grandH + 22;

  // Footer note
  if (footerLines.length > 0) {
    page.drawLine({
      start: { x: marginX, y },
      end: { x: marginX + contentWidth, y },
      thickness: 0.5,
      color: COLOR_BORDER,
    });
    y -= 12;
    for (const line of footerLines) {
      page.drawText(line, {
        x: marginX,
        y,
        size: smallSize,
        font: fontRegular,
        color: COLOR_MUTED,
      });
      y -= lineHeight - 1;
    }
  }

  // Page numbering across all pages
  const allPages = pdfDoc.getPages();
  const totalPages = allPages.length;
  for (let i = 0; i < totalPages; i++) {
    const p = allPages[i]!;
    drawRightAligned(
      p,
      `Page ${i + 1} of ${totalPages}`,
      marginX + contentWidth,
      16,
      fontRegular,
      6.5,
      COLOR_MUTED,
    );
  }

  return pdfDoc.save();
}
