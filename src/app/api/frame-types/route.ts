import { NextResponse, type NextRequest } from 'next/server';
import { verifyOriginHeader } from '@/lib/auth';
import { badRequest, toErrorResponse } from '@/lib/errors';
import { requireAuth, requireSuperAdmin } from '@/lib/rbac';
import { createFrameTypeSchema } from '@/lib/validators';
import { createFrameTypeItem, listFrameTypesWithCounts } from '@/services/inventory.service';

export async function GET(request: NextRequest) {
  try {
    await requireAuth(request);
    const frameTypes = await listFrameTypesWithCounts();
    return NextResponse.json({ frameTypes }, { status: 200 });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    verifyOriginHeader(request);
    const session = await requireSuperAdmin(request);

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw badRequest('Invalid JSON body');
    }

    const parsed = createFrameTypeSchema.parse(rawBody);
    const frameType = await createFrameTypeItem(parsed, session.username);
    return NextResponse.json({ frameType }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
