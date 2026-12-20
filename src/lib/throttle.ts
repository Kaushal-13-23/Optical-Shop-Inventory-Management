import { normalizeUsername } from '@/lib/sanitize';

/**
 * Best-effort per-instance login failure throttler (FR-AUTH-06).
 * After 5 consecutive failed logins for a username, locks out attempts for 15 minutes.
 *
 * NOTE: On Vercel serverless, state lives per warm instance (not shared across cold starts
 * or concurrent instances). Accepted under SRS A-03 (1 to 3 counter terminals) and documented
 * in README.md.
 */

export const MAX_FAILED_LOGIN_ATTEMPTS = 5;
export const LOGIN_LOCKOUT_MS = 15 * 60 * 1000;

interface ThrottleEntry {
  failures: number;
  lockedUntilMs: number | null;
}

export interface ThrottleCheckResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export class LoginThrottler {
  private readonly entries = new Map<string, ThrottleEntry>();
  private readonly maxFailures: number;
  private readonly lockoutMs: number;

  constructor(
    maxFailures: number = MAX_FAILED_LOGIN_ATTEMPTS,
    lockoutMs: number = LOGIN_LOCKOUT_MS,
  ) {
    this.maxFailures = maxFailures;
    this.lockoutMs = lockoutMs;
  }

  check(username: string, nowMs: number = Date.now()): ThrottleCheckResult {
    const key = normalizeUsername(username);
    const entry = this.entries.get(key);
    if (!entry || entry.lockedUntilMs === null) {
      return { allowed: true, retryAfterSeconds: 0 };
    }
    if (nowMs >= entry.lockedUntilMs) {
      this.entries.delete(key);
      return { allowed: true, retryAfterSeconds: 0 };
    }
    const retryAfterSeconds = Math.ceil((entry.lockedUntilMs - nowMs) / 1000);
    return { allowed: false, retryAfterSeconds };
  }

  recordFailure(username: string, nowMs: number = Date.now()): ThrottleCheckResult {
    const key = normalizeUsername(username);
    const existing = this.entries.get(key);
    const failures =
      existing && (existing.lockedUntilMs === null || nowMs < existing.lockedUntilMs)
        ? existing.failures + 1
        : 1;

    if (failures >= this.maxFailures) {
      const lockedUntilMs = nowMs + this.lockoutMs;
      this.entries.set(key, { failures, lockedUntilMs });
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil(this.lockoutMs / 1000),
      };
    }

    this.entries.set(key, { failures, lockedUntilMs: null });
    return { allowed: true, retryAfterSeconds: 0 };
  }

  recordSuccess(username: string): void {
    this.entries.delete(normalizeUsername(username));
  }

  reset(): void {
    this.entries.clear();
  }
}

export const loginThrottler = new LoginThrottler();
