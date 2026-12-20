import { redirect } from 'next/navigation';
import { BillingTerminal } from '@/components/billing/BillingTerminal';
import { getServerSession } from '@/lib/rbac';
import { getActiveCatalog } from '@/services/billing.service';

export const dynamic = 'force-dynamic';

export default async function BillingPage() {
  const session = await getServerSession();
  if (!session) {
    redirect('/login');
  }

  const catalog = await getActiveCatalog();
  const defaultCountryCode = process.env.DEFAULT_COUNTRY_CODE ?? '91';
  const shopName = process.env.SHOP_NAME ?? 'Optical Shop';

  return (
    <BillingTerminal
      initialCatalog={catalog}
      defaultCountryCode={defaultCountryCode}
      shopName={shopName}
    />
  );
}
