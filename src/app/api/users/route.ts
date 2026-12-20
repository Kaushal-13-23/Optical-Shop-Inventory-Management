import { NextResponse, type NextRequest } from 'next/server';
import { verifyOriginHeader } from '@/lib/auth';
import { badRequest, toErrorResponse } from '@/lib/errors';
import { requireSuperAdmin } from '@/lib/rbac';
import { createUserSchema, updateUserSchema } from '@/lib/validators';
import { createAdminAccount, listAllSafeUsers, updateUserAccount } from '@/services/users.service';

export async function GET(request: NextRequest) {
  try {
    await requireSuperAdmin(request);
    const users = await listAllSafeUsers();
    return NextResponse.json({ users }, { status: 200 });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    verifyOriginHeader(request);
    await requireSuperAdmin(request);

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw badRequest('Invalid JSON body');
    }

    const parsed = createUserSchema.parse(rawBody);
    const user = await createAdminAccount(parsed);
    return NextResponse.json({ user }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    verifyOriginHeader(request);
    await requireSuperAdmin(request);

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw badRequest('Invalid JSON body');
    }

    const parsed = updateUserSchema.parse(rawBody);
    const user = await updateUserAccount(parsed);
    return NextResponse.json({ user }, { status: 200 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
