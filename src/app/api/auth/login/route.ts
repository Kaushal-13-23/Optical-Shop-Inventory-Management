import { NextResponse, type NextRequest } from 'next/server';
import { buildSessionCookieOptions, shouldUseSecureCookie, signSessionToken } from '@/lib/auth';
import { badRequest, toErrorResponse } from '@/lib/errors';
import { loginSchema } from '@/lib/validators';
import { authenticateUser } from '@/services/users.service';

export async function POST(request: NextRequest) {
  try {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw badRequest('Invalid JSON body');
    }

    const parsed = loginSchema.parse(rawBody);
    const user = await authenticateUser(parsed.username, parsed.password);
    const token = await signSessionToken({
      user_id: user.user_id,
      username: user.username,
      role: user.role,
    });

    const response = NextResponse.json({ user }, { status: 200 });
    response.cookies.set({
      ...buildSessionCookieOptions(shouldUseSecureCookie(request)),
      value: token,
    });
    return response;
  } catch (err) {
    return toErrorResponse(err);
  }
}
