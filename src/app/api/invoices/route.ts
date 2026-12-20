import { NextResponse, type NextRequest } from 'next/server';
import { verifyOriginHeader } from '@/lib/auth';
import { badRequest, toErrorResponse } from '@/lib/errors';
import { requireAuth } from '@/lib/rbac';
import { createInvoiceSchema } from '@/lib/validators';
import { finalizeInvoice, queryInvoices } from '@/services/billing.service';

export async function GET(request: NextRequest) {
  try {
    await requireAuth(request);
    const sp = request.nextUrl.searchParams;
    const rawPage = sp.get('page');
    const rawPageSize = sp.get('pageSize');

    const result = await queryInvoices({
      search: sp.get('search') ?? undefined,
      fromDate: sp.get('from') ?? undefined,
      toDate: sp.get('to') ?? undefined,
      page: rawPage ? Number.parseInt(rawPage, 10) : 1,
      pageSize: rawPageSize ? Number.parseInt(rawPageSize, 10) : 20,
    });

    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    return toErrorResponse(err);
  }
}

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

    const parsed = createInvoiceSchema.parse(rawBody);
    const result = await finalizeInvoice(parsed, session.username);
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
