import { NextResponse, type NextRequest } from 'next/server';
import { verifyOriginHeader } from '@/lib/auth';
import { badRequest, toErrorResponse } from '@/lib/errors';
import { requireAuth } from '@/lib/rbac';
import { stockUpdateSchema } from '@/lib/validators';
import { updateFrameStock } from '@/services/inventory.service';

export async function PATCH(request: NextRequest, context: { params: Promise<{ sku: string }> }) {
  try {
    verifyOriginHeader(request);
    const session = await requireAuth(request);

    const { sku } = await context.params;
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw badRequest('Invalid JSON body');
    }

    const parsed = stockUpdateSchema.parse(rawBody);
    const result = await updateFrameStock(decodeURIComponent(sku), parsed, session.username);
    return NextResponse.json(
      { frame: result.item, log: result.log, changed: result.changed },
      { status: 200 },
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}
