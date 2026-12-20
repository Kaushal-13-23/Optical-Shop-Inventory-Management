import { NextResponse, type NextRequest } from 'next/server';
import { buildClearCookieOptions, shouldUseSecureCookie, verifyOriginHeader } from '@/lib/auth';
import { toErrorResponse } from '@/lib/errors';

export async function POST(request: NextRequest) {
  try {
    verifyOriginHeader(request);
    const response = NextResponse.json({ ok: true }, { status: 200 });
    response.cookies.set(buildClearCookieOptions(shouldUseSecureCookie(request)));
    return response;
  } catch (err) {
    return toErrorResponse(err);
  }
}
