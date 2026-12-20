/**
 * Asia/Kolkata (IST, UTC+05:30) date helpers (DR-04, NFR-COM-02, Section 8).
 * IST does not observe daylight saving time, so the offset is always +05:30.
 */

const IST_TIMEZONE = 'Asia/Kolkata';
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toIstShiftedDate(date: Date): Date {
  return new Date(date.getTime() + IST_OFFSET_MS);
}

/**
 * Formats a Date as ISO-8601 with explicit +05:30 offset (DR-04).
 * Example: 2026-12-20T12:34:51+05:30
 */
export function nowIstIso(date: Date = new Date()): string {
  const ist = toIstShiftedDate(date);
  const year = ist.getUTCFullYear();
  const month = pad2(ist.getUTCMonth() + 1);
  const day = pad2(ist.getUTCDate());
  const hours = pad2(ist.getUTCHours());
  const minutes = pad2(ist.getUTCMinutes());
  const seconds = pad2(ist.getUTCSeconds());
  return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}+05:30`;
}

/**
 * Returns the IST calendar date key as YYYY-MM-DD.
 */
export function toIstDateKey(input: Date | string): string {
  const date = typeof input === 'string' ? new Date(input) : input;
  const ist = toIstShiftedDate(date);
  return `${ist.getUTCFullYear()}-${pad2(ist.getUTCMonth() + 1)}-${pad2(ist.getUTCDate())}`;
}

/**
 * Returns the IST year-month key as YYYYMM (used in INV-YYYYMM-0001).
 */
export function toIstYearMonthCompact(date: Date = new Date()): string {
  const ist = toIstShiftedDate(date);
  return `${ist.getUTCFullYear()}${pad2(ist.getUTCMonth() + 1)}`;
}

/**
 * Returns the IST month key as YYYY-MM (for current-month revenue aggregation).
 */
export function toIstMonthKey(input: Date | string): string {
  return toIstDateKey(input).slice(0, 7);
}

/**
 * Formats a timestamp in IST for UI/PDF display: DD-MMM-YYYY HH:mm (NFR-COM-02).
 * Example: 20-Dec-2026 12:34
 */
export function formatIstDisplay(input: Date | string): string {
  const date = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(date.getTime())) {
    return String(input);
  }
  const ist = toIstShiftedDate(date);
  const day = pad2(ist.getUTCDate());
  const monthLabel = MONTHS_SHORT[ist.getUTCMonth()] ?? '';
  const year = ist.getUTCFullYear();
  const hours = pad2(ist.getUTCHours());
  const minutes = pad2(ist.getUTCMinutes());
  return `${day}-${monthLabel}-${year} ${hours}:${minutes}`;
}

/**
 * Returns trailing N IST date keys (oldest to newest), ending today in IST.
 */
export function getTrailingIstDateKeys(days: number, now: Date = new Date()): string[] {
  const keys: string[] = [];
  const baseIst = toIstShiftedDate(now);
  const startUtcMs = Date.UTC(
    baseIst.getUTCFullYear(),
    baseIst.getUTCMonth(),
    baseIst.getUTCDate(),
  );
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(startUtcMs - i * 24 * 60 * 60 * 1000);
    keys.push(`${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`);
  }
  return keys;
}

export { IST_TIMEZONE };
