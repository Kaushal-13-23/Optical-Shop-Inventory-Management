'use client';

import { Download, MessageSquare, Printer } from 'lucide-react';
import { buildWhatsAppUrl, isPlaceholderPdfUrl } from '@/lib/whatsapp';

interface InvoiceDispatchActionsProps {
  invoiceNo: string;
  customerName: string;
  customerPhone: string;
  grandTotal: number;
  pdfUrl: string;
  shopName: string;
  defaultCountryCode: string;
  compact?: boolean;
}

/**
 * Shared Print / Download / WhatsApp dispatch bar using the single stored PDF URL
 * (FR-DISP-03, FR-DISP-04, FR-DISP-06). Zero email controls (dropped from v1.0.0).
 */
export function InvoiceDispatchActions({
  invoiceNo,
  customerName,
  customerPhone,
  grandTotal,
  pdfUrl,
  shopName,
  defaultCountryCode,
  compact = false,
}: InvoiceDispatchActionsProps) {
  const isPlaceholder = isPlaceholderPdfUrl(pdfUrl);

  if (isPlaceholder) {
    return (
      <div className="space-y-2">
        <p className="inline-block border border-status-low/40 bg-status-low/5 px-2.5 py-1 text-xs font-medium text-status-low">
          Placeholder document, not available
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled
            className="inline-flex cursor-not-allowed items-center gap-1.5 border border-border-erp bg-canvas px-3 py-1.5 text-xs text-ink/45"
          >
            <Printer className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Print Bill</span>
          </button>
          <button
            type="button"
            disabled
            className="inline-flex cursor-not-allowed items-center gap-1.5 border border-border-erp bg-canvas px-3 py-1.5 text-xs text-ink/45"
          >
            <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Download PDF</span>
          </button>
          <button
            type="button"
            disabled
            className="inline-flex cursor-not-allowed items-center gap-1.5 border border-border-erp bg-canvas px-3 py-1.5 text-xs text-ink/45"
          >
            <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Send via WhatsApp</span>
          </button>
        </div>
      </div>
    );
  }

  const waUrl = buildWhatsAppUrl(
    customerPhone,
    {
      customerName,
      shopName,
      invoiceNo,
      grandTotal,
      pdfUrl,
    },
    defaultCountryCode,
  );

  function handlePrint() {
    const printWin = window.open(pdfUrl, '_blank', 'noopener,noreferrer');
    if (printWin) {
      printWin.addEventListener(
        'load',
        () => {
          try {
            printWin.print();
          } catch {
            // Cross-origin PDF viewer handles printing directly via user Ctrl+P / Print button.
          }
        },
        { once: true },
      );
    }
  }

  const btnCls = compact
    ? 'inline-flex items-center gap-1 border border-border-erp bg-surface px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-canvas'
    : 'inline-flex items-center gap-1.5 border border-border-erp bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-canvas';

  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={handlePrint} className={btnCls}>
        <Printer className="h-3.5 w-3.5" strokeWidth={1.5} />
        <span>Print Bill</span>
      </button>
      <a
        href={pdfUrl}
        download={`${invoiceNo}.pdf`}
        target="_blank"
        rel="noopener noreferrer"
        className={btnCls}
      >
        <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
        <span>Download PDF</span>
      </a>
      {waUrl ? (
        <a
          href={waUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={
            compact
              ? 'inline-flex items-center gap-1 border border-accent bg-accent px-2.5 py-1 text-[11px] font-medium text-surface hover:bg-accent/90'
              : 'inline-flex items-center gap-1.5 border border-accent bg-accent px-3 py-1.5 text-xs font-medium text-surface hover:bg-accent/90'
          }
        >
          <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.5} />
          <span>Send via WhatsApp</span>
        </a>
      ) : (
        <button
          type="button"
          disabled
          title="Invalid customer phone number"
          className="inline-flex cursor-not-allowed items-center gap-1.5 border border-border-erp bg-canvas px-3 py-1.5 text-xs text-ink/45"
        >
          <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.5} />
          <span>Send via WhatsApp</span>
        </button>
      )}
    </div>
  );
}
