import { NextResponse, type NextRequest } from 'next/server';
import { verifyOriginHeader } from '@/lib/auth';
import { badRequest, toErrorResponse } from '@/lib/errors';
import { requireAuth } from '@/lib/rbac';
import { changePasswordSchema } from '@/lib/validators';
import { changeOwnPassword } from '@/services/users.service';

export async function POST(request: NextRequest) {
  try {
    verifyOriginHeader(request);
    const session = await requireAuth(request);

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw badRequest('Invalid JSON body');
    }

    const parsed = changePasswordSchema.parse(rawBody);
    await changeOwnPassword({
      user_id: session.user_id,
      current_password: parsed.current_password,
      new_password: parsed.new_password,
    });

    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
