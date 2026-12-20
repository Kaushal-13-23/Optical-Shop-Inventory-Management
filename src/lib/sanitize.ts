/**
 * Sanitisation helpers for Google Sheets safety, SKUs and phone numbers
 * (NFR-SEC-03, DR-01, A-02, FR-BILL-01, FR-DISP-04).
 */

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

/**
 * Neutralises potential spreadsheet formula injection by prefixing an apostrophe
 * when text begins with =, +, -, @, tab, or carriage return (NFR-SEC-03).
 * Intended for values written with USER_ENTERED or exported to CSV/Excel.
 * Note: sheets.ts writes user data with RAW input mode as the primary defence;
 * this provides defence in depth when text is later opened/exported.
 */
export function neutralizeSheetFormula(value: string): string {
  if (value.length === 0) {
    return value;
  }
  return FORMULA_PREFIX_RE.test(value) ? `'${value}` : value;
}

/**
 * Restores a string previously escaped with a leading apostrophe before a formula trigger.
 */
export function stripFormulaEscape(value: string): string {
  if (value.length >= 2 && value.startsWith("'") && FORMULA_PREFIX_RE.test(value.slice(1))) {
    return value.slice(1);
  }
  return value;
}

/**
 * Normalises a SKU to trimmed uppercase (DR-01).
 */
export function normalizeSku(sku: string): string {
  return sku.trim().toUpperCase();
}

/**
 * Normalises a username to trimmed lowercase (SRS Section 3.1).
 */
export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

export interface NormalizedPhoneResult {
  valid: boolean;
  /** Value stored in Invoices.customer_phone (10 digits for Indian, full digits otherwise). */
  stored: string;
  /** Digits including country code for wa.me link (no leading +). */
  waDigits: string;
  error?: string;
}

/**
 * Sanitises and validates customer mobile input (FR-BILL-01, A-02, FR-DISP-04).
 * - Strips spaces, dashes, parentheses, and a leading '+'.
 * - If exactly 10 digits: requires first digit 6-9 (Indian mobile), stores 10 digits,
 *   wa.me digits prepend defaultCountryCode (default '91').
 * - If explicitly prefixed with country code (e.g. +919876543210 or +14155550199):
 *   stores 10 digits when Indian +91 followed by valid 10-digit mobile; otherwise stores
 *   full digits (11-15 digits) as explicitly entered.
 */
export function normalizePhone(raw: string, defaultCountryCode = '91'): NormalizedPhoneResult {
  const trimmed = raw.trim();
  const hasExplicitPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/[\s\-()+]/g, '');

  if (!/^\d+$/.test(digits)) {
    return {
      valid: false,
      stored: '',
      waDigits: '',
      error: 'Mobile number must contain digits only',
    };
  }

  if (digits.length === 10) {
    if (!/^[6-9]\d{9}$/.test(digits)) {
      return {
        valid: false,
        stored: '',
        waDigits: '',
        error: 'Indian 10-digit mobile number must start with 6, 7, 8 or 9',
      };
    }
    return {
      valid: true,
      stored: digits,
      waDigits: `${defaultCountryCode}${digits}`,
    };
  }

  if (hasExplicitPlus && digits.length === 12 && digits.startsWith('91')) {
    const local = digits.slice(2);
    if (!/^[6-9]\d{9}$/.test(local)) {
      return {
        valid: false,
        stored: '',
        waDigits: '',
        error: 'Indian mobile number after +91 must start with 6, 7, 8 or 9',
      };
    }
    return {
      valid: true,
      stored: local,
      waDigits: digits,
    };
  }

  if (digits.length >= 11 && digits.length <= 15) {
    return {
      valid: true,
      stored: digits,
      waDigits: digits,
    };
  }

  return {
    valid: false,
    stored: '',
    waDigits: '',
    error: 'Enter a valid 10-digit mobile number (or include a country code)',
  };
}
