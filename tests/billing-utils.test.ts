import { describe, expect, it } from 'vitest';
import { computeInvoiceTotals } from '@/lib/money';
import { neutralizeSheetFormula, normalizePhone } from '@/lib/sanitize';
import { createInvoiceSchema } from '@/lib/validators';
import {
  buildActiveCatalog,
  filterAndPaginateInvoices,
  mergeRequestedLines,
  nextInvoiceNumber,
} from '@/services/billing.service';
import type { InvoiceRecord } from '@/types/domain';

describe('billing pure utilities (FR-BILL, DR-04, DR-05, NFR-REL-02, NFR-SEC-03)', () => {
  it('computes totals in integer paise without floating-point drift', () => {
    const totals = computeInvoiceTotals(
      [
        { qty: 1, unitPrice: 100.1 },
        { qty: 2, unitPrice: 50.2 },
      ],
      20.5,
    );
    expect(totals.subtotal).toBe(200.5);
    expect(totals.discount).toBe(20.5);
    expect(totals.grandTotal).toBe(180);
  });

  it('rejects discount greater than subtotal or negative discount', () => {
    expect(() => computeInvoiceTotals([{ qty: 1, unitPrice: 500 }], 501)).toThrow(/exceed/i);
    expect(() => computeInvoiceTotals([{ qty: 1, unitPrice: 500 }], -1)).toThrow(/negative/i);
    expect(computeInvoiceTotals([{ qty: 1, unitPrice: 500 }], 500).grandTotal).toBe(0);
  });

  it('sanitises Indian and international phone numbers (FR-BILL-01, A-02)', () => {
    expect(normalizePhone('9876543210')).toEqual({
      valid: true,
      stored: '9876543210',
      waDigits: '919876543210',
    });
    expect(normalizePhone('+91 98765-43210')).toEqual({
      valid: true,
      stored: '9876543210',
      waDigits: '919876543210',
    });
    expect(normalizePhone('+1 415-555-0199')).toEqual({
      valid: true,
      stored: '14155550199',
      waDigits: '14155550199',
    });
    expect(normalizePhone('5876543210').valid).toBe(false);
    expect(normalizePhone('12345').valid).toBe(false);
  });

  it('generates monthly sequential IST invoice numbers with rollover', () => {
    // 2026-11-30T18:29:59Z = 2026-11-30 23:59:59 IST
    const novEnd = new Date('2026-11-30T18:29:59.000Z');
    // 2026-11-30T18:30:00Z = 2026-12-01 00:00:00 IST
    const decStart = new Date('2026-11-30T18:30:00.000Z');

    const existing = ['INV-202611-0001', 'INV-202611-0042'];
    expect(nextInvoiceNumber(existing, novEnd)).toBe('INV-202611-0043');
    expect(nextInvoiceNumber(existing, decStart)).toBe('INV-202612-0001');
    expect(nextInvoiceNumber([], decStart)).toBe('INV-202612-0001');
  });

  it('validates createInvoiceSchema and rejects negative/fractional quantities', () => {
    expect(
      createInvoiceSchema.safeParse({
        customer_name: 'Asha Rao',
        customer_phone: '9876543210',
        customer_email: '',
        items: [{ sku_code: 'lns-arc-001', qty: 1 }],
        discount: 0,
      }).success,
    ).toBe(true);

    expect(
      createInvoiceSchema.safeParse({
        customer_name: 'Asha Rao',
        customer_phone: '9876543210',
        items: [{ sku_code: 'LNS-ARC-001', qty: -1 }],
      }).success,
    ).toBe(false);

    expect(
      createInvoiceSchema.safeParse({
        customer_name: 'Asha Rao',
        customer_phone: '9876543210',
        items: [{ sku_code: 'LNS-ARC-001', qty: 1.5 }],
      }).success,
    ).toBe(false);

    expect(
      createInvoiceSchema.safeParse({
        customer_name: 'Asha Rao',
        customer_phone: '9876543210',
        customer_email: 'not-an-email',
        items: [{ sku_code: 'LNS-ARC-001', qty: 1 }],
      }).success,
    ).toBe(false);
  });

  it('neutralises leading formula characters on customer names (AC-09, NFR-SEC-03)', () => {
    expect(neutralizeSheetFormula('=1+1')).toBe("'=1+1");
    expect(neutralizeSheetFormula('@HYPERLINK("http://x")')).toBe('\'@HYPERLINK("http://x")');
  });

  it('merges duplicate SKUs and excludes archived items from active catalog', () => {
    const merged = mergeRequestedLines([
      { sku_code: 'lns-arc-001', qty: 1 },
      { sku_code: 'LNS-ARC-001', qty: 2 },
    ]);
    expect(merged).toEqual([{ sku_code: 'LNS-ARC-001', qty: 3, expected_unit_price: undefined }]);

    const catalog = buildActiveCatalog(
      [
        {
          sku_code: 'LNS-A',
          variety: 'ARC',
          spec_index: '1.56',
          unit_price: 800,
          stock_qty: 5,
          min_alert: 2,
          status: 'ACTIVE',
          updated_at: '',
        },
        {
          sku_code: 'LNS-ARCH',
          variety: 'Old',
          spec_index: '',
          unit_price: 500,
          stock_qty: 5,
          min_alert: 2,
          status: 'ARCHIVED',
          updated_at: '',
        },
      ],
      [{ type_id: 'FTYPE-001', type_name: 'Acetate', created_by: 'owner', created_at: '' }],
      [
        {
          sku_code: 'FRM-A',
          type_id: 'FTYPE-001',
          model_name: 'Classic',
          color_size: 'Black',
          unit_price: 1500,
          stock_qty: 3,
          min_alert: 1,
          status: 'ACTIVE',
          updated_at: '',
        },
      ],
    );
    expect(catalog.map((c) => c.sku_code)).toEqual(['FRM-A', 'LNS-A']);
  });

  it('filters and paginates invoices by query and IST date range', () => {
    const list: InvoiceRecord[] = [
      {
        invoice_no: 'INV-202612-0001',
        date_time: '2026-12-10T10:00:00+05:30',
        customer_name: 'Riya Patel',
        customer_phone: '9876500001',
        customer_email: '',
        items_json: '[]',
        subtotal: 1000,
        discount: 0,
        grand_total: 1000,
        billed_by: 'staff',
        pdf_url: 'https://example.invalid/1.pdf',
      },
      {
        invoice_no: 'INV-202612-0002',
        date_time: '2026-12-20T12:00:00+05:30',
        customer_name: 'Arjun Nair',
        customer_phone: '9876500002',
        customer_email: '',
        items_json: '[]',
        subtotal: 2000,
        discount: 0,
        grand_total: 2000,
        billed_by: 'staff',
        pdf_url: 'https://example.invalid/2.pdf',
      },
    ];
    expect(filterAndPaginateInvoices(list, { search: 'riya' }).total).toBe(1);
    expect(filterAndPaginateInvoices(list, { search: '0002' }).invoices[0]?.invoice_no).toBe(
      'INV-202612-0002',
    );
    expect(
      filterAndPaginateInvoices(list, { fromDate: '2026-12-15', toDate: '2026-12-25' }).total,
    ).toBe(1);
  });
});
