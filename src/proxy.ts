import { NextResponse, type NextRequest } from 'next/server';
import {
  SESSION_COOKIE_NAME,
  buildClearCookieOptions,
  shouldUseSecureCookie,
  verifySessionToken,
} from '@/lib/auth';

/**
 * Next.js 16 route protection proxy (FR-AUTH-03; documented in SRS Section 10.3).
 *
 * - Public paths: /login, /api/auth/login
 * - Protected API routes: return 401 JSON when cookie is missing, forged, or expired.
 * - Protected page routes: redirect to /login when cookie is missing, forged, or expired.
 * - Authenticated visitors on /login: redirect to /.
 *
 * Note: Per-request ACTIVE status verification (<=60s cache, FR-AUTH-05) and server-side
 * RBAC (FR-AUTH-04) run inside Route Handlers and Server Components via requireAuth /
 * requireSuperAdmin / getServerSession so proxy.ts stays fast and free of Sheets calls.
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isApi = pathname.startsWith('/api/');
  const isPublicPage = pathname === '/login';
  const isPublicApi = pathname === '/api/auth/login';

  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = token ? await verifySessionToken(token) : null;

  if (isPublicApi) {
    return NextResponse.next();
  }

  if (isPublicPage) {
    if (session) {
      return NextResponse.redirect(new URL('/', request.url));
    }
    return NextResponse.next();
  }

  if (!session) {
    if (isApi) {
      return NextResponse.json(
        {
          error: {
            code: 'UNAUTHORIZED',
            message: 'Authentication required',
          },
        },
        { status: 401 },
      );
    }

    const loginUrl = new URL('/login', request.url);
    const response = NextResponse.redirect(loginUrl);
    if (token) {
      response.cookies.set(buildClearCookieOptions(shouldUseSecureCookie(request)));
    }
    return response;
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|woff2?)$).*)',
  ],
};
