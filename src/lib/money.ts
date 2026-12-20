/**
 * Currency helpers using integer paise internally (DR-05, NFR-REL-02, NFR-COM-02).
 */

/**
 * Converts a rupee amount to integer paise, rejecting non-finite numbers.
 */
export function toPaise(rupees: number): number {
  if (!Number.isFinite(rupees)) {
    throw new Error('Currency value must be a finite number');
  }
  return Math.round(rupees * 100);
}

/**
 * Converts integer paise back to rupees with at most two decimal places.
 */
export function fromPaise(paise: number): number {
  return Math.round(paise) / 100;
}

/**
 * Rounds a rupee amount to at most two decimal places via integer paise.
 */
export function roundRupees(rupees: number): number {
  return fromPaise(toPaise(rupees));
}

export interface ComputedInvoiceTotals {
  lineTotalsPaise: number[];
  subtotalPaise: number;
  discountPaise: number;
  grandTotalPaise: number;
  subtotal: number;
  discount: number;
  grandTotal: number;
}

/**
 * Computes non-GST invoice totals in integer paise (FR-BILL-04, DR-05).
 * Discount is a flat INR amount and cannot exceed subtotal.
 */
export function computeInvoiceTotals(
  lines: ReadonlyArray<{ qty: number; unitPrice: number }>,
  discountRupees: number,
): ComputedInvoiceTotals {
  const lineTotalsPaise = lines.map((line) => {
    if (!Number.isInteger(line.qty) || line.qty <= 0) {
      throw new Error('Line quantity must be a positive integer');
    }
    const unitPaise = toPaise(line.unitPrice);
    if (unitPaise < 0) {
      throw new Error('Unit price cannot be negative');
    }
    return line.qty * unitPaise;
  });

  const subtotalPaise = lineTotalsPaise.reduce((sum, v) => sum + v, 0);
  const discountPaise = toPaise(discountRupees);

  if (discountPaise < 0) {
    throw new Error('Discount cannot be negative');
  }
  if (discountPaise > subtotalPaise) {
    throw new Error('Discount cannot exceed subtotal');
  }

  const grandTotalPaise = subtotalPaise - discountPaise;

  return {
    lineTotalsPaise,
    subtotalPaise,
    discountPaise,
    grandTotalPaise,
    subtotal: fromPaise(subtotalPaise),
    discount: fromPaise(discountPaise),
    grandTotal: fromPaise(grandTotalPaise),
  };
}

const inrNumberFormatter = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Formats INR with Indian digit grouping, e.g. 1,25,000.00 (NFR-COM-02).
 */
export function formatInrNumber(rupees: number): string {
  return inrNumberFormatter.format(roundRupees(rupees));
}

/**
 * Formats INR with the rupee symbol (for UI & PDF with rupee-capable font).
 */
export function formatInr(rupees: number): string {
  return `\u20B9${formatInrNumber(rupees)}`;
}

/**
 * Formats INR as ASCII label (for plain-text WhatsApp messages, FR-DISP-04).
 */
export function formatInrText(rupees: number): string {
  return `INR ${formatInrNumber(rupees)}`;
}
