import { SignJWT, jwtVerify } from 'jose';
import type { NextRequest } from 'next/server';
import { getSessionSecret } from '@/lib/env';
import { forbidden, unauthorized } from '@/lib/errors';
import { listUsers } from '@/lib/sheets';
import type { UserRole, UserStatus } from '@/types/domain';

export const SESSION_COOKIE_NAME = 'osim_session';
/** 8-hour fixed session lifetime with no silent extension (FR-AUTH-02). */
export const SESSION_MAX_AGE_SECONDS = 8 * 60 * 60;
/** Maximum TTL for caching user ACTIVE status (FR-AUTH-05). */
export const ACTIVE_USER_CACHE_TTL_MS = 60 * 1000;

export interface SessionPayload {
  user_id: string;
  username: string;
  role: UserRole;
}

function getEncodedSecret(): Uint8Array {
  return new TextEncoder().encode(getSessionSecret());
}

/**
 * Signs an HS256 JWT carrying user_id, username, and role with an 8h expiry (FR-AUTH-02).
 */
export async function signSessionToken(
  payload: SessionPayload,
  nowMs: number = Date.now(),
): Promise<string> {
  const issuedAtSec = Math.floor(nowMs / 1000);
  const expiresAtSec = issuedAtSec + SESSION_MAX_AGE_SECONDS;
  return new SignJWT({
    user_id: payload.user_id,
    username: payload.username,
    role: payload.role,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt(issuedAtSec)
    .setExpirationTime(expiresAtSec)
    .sign(getEncodedSecret());
}

/**
 * Verifies a JWT session token. Returns null on missing, forged, malformed, or expired tokens.
 */
export async function verifySessionToken(
  token: string,
  currentDate: Date = new Date(),
): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getEncodedSecret(), {
      algorithms: ['HS256'],
      currentDate,
    });
    const userId = payload.user_id;
    const username = payload.username;
    const role = payload.role;
    if (
      typeof userId !== 'string' ||
      userId.length === 0 ||
      typeof username !== 'string' ||
      username.length === 0 ||
      (role !== 'SUPER_ADMIN' && role !== 'ADMIN')
    ) {
      return null;
    }
    return { user_id: userId, username, role };
  } catch {
    return null;
  }
}

/**
 * Determines whether cookies should set the Secure flag (NFR-SEC-01).
 * Non-Secure is permitted strictly on localhost during non-production development.
 */
export function shouldUseSecureCookie(request: Pick<Request, 'headers' | 'url'>): boolean {
  if (process.env.NODE_ENV === 'production') {
    return true;
  }
  const forwardedProto = request.headers.get('x-forwarded-proto');
  if (forwardedProto === 'https') {
    return true;
  }
  const hostHeader = (request.headers.get('host') ?? '').toLowerCase();
  const hostname = hostHeader.split(':')[0] ?? '';
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]') {
    return false;
  }
  try {
    const url = new URL(request.url);
    if (
      url.protocol === 'http:' &&
      (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '::1')
    ) {
      return false;
    }
  } catch {
    return true;
  }
  return true;
}

export function buildSessionCookieOptions(secure: boolean) {
  return {
    name: SESSION_COOKIE_NAME,
    httpOnly: true,
    secure,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  };
}

export function buildClearCookieOptions(secure: boolean) {
  return {
    name: SESSION_COOKIE_NAME,
    value: '',
    httpOnly: true,
    secure,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: 0,
  };
}

/**
 * Extracts the host value representing this server from headers or URL.
 */
function getExpectedHost(request: Pick<Request, 'headers' | 'url'>): string {
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  if (forwardedHost) {
    return forwardedHost.toLowerCase();
  }
  const hostHeader = request.headers.get('host')?.trim();
  if (hostHeader) {
    return hostHeader.toLowerCase();
  }
  try {
    return new URL(request.url).host.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Pure CSRF Origin header check (NFR-SEC-07).
 * Rejects missing, malformed, or cross-origin Origin headers on state-changing routes.
 */
export function isAllowedOrigin(originHeader: string | null, expectedHost: string): boolean {
  if (!originHeader || !expectedHost) {
    return false;
  }
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(originHeader);
  } catch {
    return false;
  }
  if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
    return false;
  }
  return parsedOrigin.host.toLowerCase() === expectedHost.toLowerCase();
}

/**
 * Enforces same-origin Origin header on cookie-authenticated state-changing routes (NFR-SEC-07).
 */
export function verifyOriginHeader(request: NextRequest | Request): void {
  const originHeader = request.headers.get('origin');
  const expectedHost = getExpectedHost(request);
  if (!isAllowedOrigin(originHeader, expectedHost)) {
    throw forbidden('Invalid or missing request origin');
  }
}

// ---------------------------------------------------------------------------
// Active-user status cache (<= 60 seconds, FR-AUTH-05)
// ---------------------------------------------------------------------------

interface CachedUserStatus {
  status: UserStatus;
  role: UserRole;
  expiresAt: number;
}

const activeUserCache = new Map<string, CachedUserStatus>();

export function invalidateActiveUserCache(userId?: string): void {
  if (userId) {
    activeUserCache.delete(userId);
  } else {
    activeUserCache.clear();
  }
}

/**
 * Confirms the authenticated user still exists and is ACTIVE (cached up to 60s, FR-AUTH-05).
 * Returns the latest server-side role from Users so role changes also apply promptly.
 */
export async function assertUserActive(
  userId: string,
  nowMs: number = Date.now(),
): Promise<{ status: UserStatus; role: UserRole }> {
  const cached = activeUserCache.get(userId);
  if (cached && cached.expiresAt > nowMs) {
    if (cached.status !== 'ACTIVE') {
      throw unauthorized('Account is disabled');
    }
    return { status: cached.status, role: cached.role };
  }

  const users = await listUsers();
  const expiresAt = nowMs + ACTIVE_USER_CACHE_TTL_MS;
  for (const row of users) {
    activeUserCache.set(row.data.user_id, {
      status: row.data.status,
      role: row.data.role,
      expiresAt,
    });
  }

  const found = activeUserCache.get(userId);
  if (!found || found.status !== 'ACTIVE') {
    throw unauthorized('Account is disabled or no longer exists');
  }
  return { status: found.status, role: found.role };
}
