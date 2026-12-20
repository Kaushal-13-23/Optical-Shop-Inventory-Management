import { redirect } from 'next/navigation';
import { InvoicesHistoryClient } from '@/components/invoices/InvoicesHistoryClient';
import { getServerSession } from '@/lib/rbac';
import { queryInvoices } from '@/services/billing.service';

export const dynamic = 'force-dynamic';

export default async function InvoicesPage() {
  const session = await getServerSession();
  if (!session) {
    redirect('/login');
  }

  const initialData = await queryInvoices({ page: 1, pageSize: 20 });
  const shopName = process.env.SHOP_NAME ?? 'Optical Shop';
  const defaultCountryCode = process.env.DEFAULT_COUNTRY_CODE ?? '91';

  return (
    <InvoicesHistoryClient
      initialData={initialData}
      shopName={shopName}
      defaultCountryCode={defaultCountryCode}
    />
  );
}
