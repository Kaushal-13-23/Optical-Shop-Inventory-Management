import { NextResponse, type NextRequest } from 'next/server';
import { notFound, toErrorResponse } from '@/lib/errors';
import { requireAuth } from '@/lib/rbac';
import { getActiveCatalog, lookupActiveSku } from '@/services/billing.service';

export async function GET(request: NextRequest) {
  try {
    await requireAuth(request);
    const skuParam = request.nextUrl.searchParams.get('sku');

    if (skuParam !== null && skuParam.trim().length > 0) {
      const item = await lookupActiveSku(skuParam);
      if (!item) {
        throw notFound(`SKU "${skuParam.trim().toUpperCase()}" not found or archived`);
      }
      return NextResponse.json({ item }, { status: 200 });
    }

    const items = await getActiveCatalog();
    return NextResponse.json({ items }, { status: 200 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
