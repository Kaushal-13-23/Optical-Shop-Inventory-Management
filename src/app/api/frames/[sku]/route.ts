import { NextResponse, type NextRequest } from 'next/server';
import { verifyOriginHeader } from '@/lib/auth';
import { badRequest, toErrorResponse } from '@/lib/errors';
import { requireSuperAdmin } from '@/lib/rbac';
import { updateFrameSchema } from '@/lib/validators';
import { updateFrameItem } from '@/services/inventory.service';

export async function PATCH(request: NextRequest, context: { params: Promise<{ sku: string }> }) {
  try {
    verifyOriginHeader(request);
    await requireSuperAdmin(request);

    const { sku } = await context.params;
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw badRequest('Invalid JSON body');
    }

    const parsed = updateFrameSchema.parse(rawBody);
    const frame = await updateFrameItem(decodeURIComponent(sku), parsed);
    return NextResponse.json({ frame }, { status: 200 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
