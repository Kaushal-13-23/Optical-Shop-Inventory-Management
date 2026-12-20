import { NextResponse, type NextRequest } from 'next/server';
import { verifyOriginHeader } from '@/lib/auth';
import { badRequest, toErrorResponse } from '@/lib/errors';
import { requireAuth, requireSuperAdmin } from '@/lib/rbac';
import { createFrameSchema } from '@/lib/validators';
import {
  createFrameItem,
  listFramesWithFilters,
  type StockStatus,
} from '@/services/inventory.service';

const VALID_STOCK_STATUSES = new Set<StockStatus>(['IN_STOCK', 'LOW_STOCK', 'OUT_OF_STOCK']);

export async function GET(request: NextRequest) {
  try {
    await requireAuth(request);
    const { searchParams } = request.nextUrl;
    const rawStatus = searchParams.get('status') ?? '';
    const status = VALID_STOCK_STATUSES.has(rawStatus as StockStatus)
      ? (rawStatus as StockStatus)
      : undefined;

    const result = await listFramesWithFilters({
      search: searchParams.get('search') ?? undefined,
      typeId: searchParams.get('typeId') ?? undefined,
      status,
      includeArchived: searchParams.get('includeArchived') === 'true',
    });

    return NextResponse.json(result, { status: 200 });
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

    const parsed = createFrameSchema.parse(rawBody);
    const frame = await createFrameItem(parsed, session.username);
    return NextResponse.json({ frame }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
