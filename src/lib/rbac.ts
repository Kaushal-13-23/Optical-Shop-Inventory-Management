import { cookies } from 'next/headers';
import type { NextRequest } from 'next/server';
import {
  SESSION_COOKIE_NAME,
  assertUserActive,
  verifySessionToken,
  type SessionPayload,
} from '@/lib/auth';
import { forbidden, unauthorized } from '@/lib/errors';
import type { UserRole } from '@/types/domain';

/**
 * Pure role helper functions (FR-AUTH-04).
 */
export function isSuperAdmin(role: UserRole): boolean {
  return role === 'SUPER_ADMIN';
}

export function hasRole(userRole: UserRole, allowedRoles: ReadonlyArray<UserRole>): boolean {
  return allowedRoles.includes(userRole);
}

export function assertSuperAdminRole(role: UserRole): void {
  if (!isSuperAdmin(role)) {
    throw forbidden('Super Admin access required');
  }
}

/**
 * Reads and verifies the JWT session cookie from an incoming Request without hitting Sheets.
 */
export async function getSessionFromRequest(
  request: NextRequest | Request,
): Promise<SessionPayload | null> {
  const token =
    'cookies' in request && typeof request.cookies?.get === 'function'
      ? request.cookies.get(SESSION_COOKIE_NAME)?.value
      : extractCookieValue(request.headers.get('cookie'), SESSION_COOKIE_NAME);

  if (!token) {
    return null;
  }
  return verifySessionToken(token);
}

function extractCookieValue(cookieHeader: string | null, name: string): string | undefined {
  if (!cookieHeader) {
    return undefined;
  }
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    if (key === name) {
      return decodeURIComponent(trimmed.slice(eqIdx + 1).trim());
    }
  }
  return undefined;
}

/**
 * Verifies the session JWT and confirms the user is still ACTIVE (FR-AUTH-02, FR-AUTH-05).
 * Throws 401 if unauthenticated or disabled.
 */
export async function requireAuth(request: NextRequest | Request): Promise<SessionPayload> {
  const session = await getSessionFromRequest(request);
  if (!session) {
    throw unauthorized('Authentication required');
  }
  const current = await assertUserActive(session.user_id);
  return {
    user_id: session.user_id,
    username: session.username,
    role: current.role,
  };
}

/**
 * Verifies authentication, ACTIVE status, and SUPER_ADMIN role (FR-AUTH-04).
 * Throws 401 if unauthenticated/disabled, 403 if ADMIN.
 */
export async function requireSuperAdmin(request: NextRequest | Request): Promise<SessionPayload> {
  const session = await requireAuth(request);
  assertSuperAdminRole(session.role);
  return session;
}

/**
 * Server Component helper to retrieve the active authenticated session.
 * Returns null if missing, invalid, expired, or disabled.
 */
export async function getServerSession(): Promise<SessionPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) {
    return null;
  }
  const session = await verifySessionToken(token);
  if (!session) {
    return null;
  }
  try {
    const current = await assertUserActive(session.user_id);
    return {
      user_id: session.user_id,
      username: session.username,
      role: current.role,
    };
  } catch {
    return null;
  }
}
