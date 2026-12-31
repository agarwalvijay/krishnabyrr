import RichText from './RichText';

// The exchange policy as written in Admin → Settings → Exchange, shown on
// /pages/exchanges and in the checkout window, so the two never drift apart.

export interface ExchangeText {
  policy: string;
  policy_updated_at: string | null;
  ack: string;
  product_line: string;
  reasons: Array<{ value: string; label: string }>;
  /** The exchange window in days, as set in Settings. */
  days?: number;
  whatsapp_url: string | null;
}

/** Used only if the shop cannot reach the settings: the WhatsApp number to fall back on. */
export const FALLBACK_WA_URL = 'https://wa.me/918076664500';

export default function ExchangePolicyContent({ text }: { text: ExchangeText | null }) {
  if (!text) {
    return (
      <p>
        Our exchange policy could not be loaded just now. Please see the{' '}
        <a href="/pages/exchanges" className="text-kb-teal underline">Exchange Policy page</a>, or message us on{' '}
        <a href={FALLBACK_WA_URL} target="_blank" rel="noopener noreferrer" className="text-kb-teal underline">WhatsApp</a>.
      </p>
    );
  }
  const updated = text.policy_updated_at
    ? new Date(text.policy_updated_at).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' })
    : null;
  return (
    <>
      {updated && (
        <p className="text-kb-muted text-xs uppercase tracking-widest font-medium">Last updated {updated}</p>
      )}
      <RichText text={text.policy} />
    </>
  );
}
