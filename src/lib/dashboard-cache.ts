/**
 * Short-lived server-side cache strictly for dashboard reads (<= 30s, NFR-PERF-04).
 *
 * CRITICAL: Billing stock verification MUST NEVER read from this cache.
 * Invalidated on any inventory/stock mutation made through our APIs.
 */

export const DASHBOARD_CACHE_TTL_MS = 30 * 1000;

interface CacheEntry<T> {
  value: T;
  expiresAtMs: number;
}

let entry: CacheEntry<unknown> | null = null;

export function getCachedDashboard<T>(nowMs: number = Date.now()): T | null {
  if (!entry || entry.expiresAtMs <= nowMs) {
    entry = null;
    return null;
  }
  return entry.value as T;
}

export function setCachedDashboard<T>(value: T, nowMs: number = Date.now()): void {
  entry = {
    value,
    expiresAtMs: nowMs + DASHBOARD_CACHE_TTL_MS,
  };
}

export function invalidateDashboardCache(): void {
  entry = null;
}
