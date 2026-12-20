import { NextResponse, type NextRequest } from 'next/server';
import { toErrorResponse } from '@/lib/errors';
import { requireAuth } from '@/lib/rbac';
import { getDashboardSnapshot } from '@/services/dashboard.service';

export async function GET(request: NextRequest) {
  try {
    await requireAuth(request);
    const forceRefresh = request.nextUrl.searchParams.get('refresh') === 'true';
    const { snapshot, cached } = await getDashboardSnapshot({ forceRefresh });
    return NextResponse.json({ ...snapshot, cached }, { status: 200 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
