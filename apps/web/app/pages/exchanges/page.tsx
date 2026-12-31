import { type Metadata } from 'next';
import PolicyPage from '@/app/components/PolicyPage';
import ExchangePolicyContent from '@/components/ui/ExchangePolicyContent';
import { serverFetch, type PublicSettings } from '@/lib/api';

export const metadata: Metadata = {
  title:       'Exchange & Refund Policy',
  description: "Krishna's Bliss exchange and refund policy: what we exchange, how to start an exchange, shipping, and when we refund.",
};

// The policy as written in Admin → Settings → Exchange (the same text as the
// checkout window). Saving it there refreshes this page.
export default async function ExchangesPolicyPage() {
  const settings = await serverFetch<PublicSettings>('/api/settings/public', { revalidate: 3600 }).catch(() => ({} as PublicSettings));
  return (
    <PolicyPage slug="exchanges" defaultTitle="Exchange & Refund Policy" cms={false}>
      <div className="space-y-4 text-sm leading-relaxed not-prose">
        <ExchangePolicyContent text={settings.exchange_text ?? null} />
      </div>
    </PolicyPage>
  );
}
