import { NextResponse, type NextRequest } from 'next/server';
import { verifyOriginHeader } from '@/lib/auth';
import { badRequest, toErrorResponse } from '@/lib/errors';
import { requireSuperAdmin } from '@/lib/rbac';
import { updateFrameTypeSchema } from '@/lib/validators';
import { deleteFrameTypeItem, renameFrameTypeItem } from '@/services/inventory.service';

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    verifyOriginHeader(request);
    await requireSuperAdmin(request);

    const { id } = await context.params;
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw badRequest('Invalid JSON body');
    }

    const parsed = updateFrameTypeSchema.parse(rawBody);
    const frameType = await renameFrameTypeItem(decodeURIComponent(id), parsed);
    return NextResponse.json({ frameType }, { status: 200 });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    verifyOriginHeader(request);
    await requireSuperAdmin(request);

    const { id } = await context.params;
    await deleteFrameTypeItem(decodeURIComponent(id));
    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
