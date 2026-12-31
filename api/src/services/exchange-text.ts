import pool from '../db/client';

/**
 * The shop's exchange wording, editable in Admin → Settings → Exchange:
 * the policy (on /pages/exchanges and in the checkout window), the checkout
 * checkbox, the line on product pages, and the reasons a customer picks from.
 *
 * Text is plain writing with a little formatting: "## " starts a heading,
 * "- " or "1. " a list item, **bold**, [words](link). {days}, {store} and
 * {whatsapp} are filled in from Settings, so the window and the number stay
 * in one place.
 */

/**
 * The shop has no delivery date, so "{days} days of delivery" is kept by
 * ending the window this many days later: {days} after shipping plus transit
 * (5–7 days to the rest of India).
 */
export const EXCHANGE_TRANSIT_DAYS = 7;

export interface ExchangeReason { value: string; label: string }

export interface ExchangeText {
  policy: string;
  /** When the policy was last saved (ISO), or null for the original text. */
  policy_updated_at: string | null;
  ack: string;
  product_line: string;
  reasons: ExchangeReason[];
}

export const EXCHANGE_DEFAULTS: Omit<ExchangeText, 'policy_updated_at'> = {
  policy: `At {store}, every piece is handcrafted with care. We want you to love what you receive. If an item reaches you with a manufacturing defect, or is not what you ordered, we will exchange it.

## What we exchange
- Items with a fabric or manufacturing defect.
- Items different from their description, or not the item you ordered.
- Ask within **{days} days** of delivery.
- The item must be unworn, unwashed and in its original condition, with all tags and the original packaging.

## What we do not exchange
- Items that have been worn, washed or altered.
- Items without their original tags or packaging.
- A change of mind, or a different size or colour.
- Custom or made-to-order pieces.

Items bought in a sale or with a coupon are exchanged on the same terms.

## How to start an exchange
You can start an exchange in either of two ways, within {days} days of delivery:
- **From your account:** go to **My Account → Orders → Request Exchange** on the order. Add a short note and photos of the problem.
- **On WhatsApp:** message us at {whatsapp} with your order number and photos of the item.

Our team will reach out within 24 hours to arrange the replacement.

## Shipping for exchanges
You send the item back to us at your own cost. We ship the replacement to you free of charge.

## Refunds
We offer **exchanges only**, not refunds, except in these cases, where we refund the full amount to your original payment method:
- We cancel your order before it ships, for example because a piece is no longer available.
- Your parcel is lost in transit.
- An exchange is approved but no replacement is available.

A refund reaches your account within 5–7 business days, depending on your bank. If a payment was only held on your card and never taken, the hold is released and nothing is charged.

For any questions, reach us on WhatsApp at {whatsapp}.`,
  ack: 'I understand {store} offers **exchanges only**, for items with a defect, and no refunds for a change of mind.',
  product_line: 'Exchanges for defects within {days} days of delivery. Read our [Exchange & Refund Policy](/pages/exchanges).',
  reasons: [
    { value: 'fabric_defect',              label: 'Fabric defect' },
    { value: 'different_from_description', label: 'Different from description' },
    { value: 'other',                      label: 'Other' },
  ],
};

export const EXCHANGE_KEYS = {
  policy:            'exchange_policy',
  policy_updated_at: 'exchange_policy_updated_at',
  ack:               'exchange_ack_text',
  product_line:      'exchange_product_line',
  reasons:           'exchange_reasons',
} as const;

const text = (v: unknown, fallback: string) => (typeof v === 'string' && v.trim() ? v : fallback);

export function cleanReasons(v: unknown): ExchangeReason[] | null {
  if (!Array.isArray(v)) return null;
  const seen = new Set<string>();
  const out: ExchangeReason[] = [];
  for (const r of v) {
    const value = typeof r?.value === 'string' ? r.value.trim() : '';
    const label = typeof r?.label === 'string' ? r.label.trim() : '';
    if (!/^[a-z0-9_]{1,60}$/.test(value) || !label || seen.has(value)) continue;
    seen.add(value);
    out.push({ value, label: label.slice(0, 80) });
  }
  return out.length ? out : null;
}

/** The wording as saved, with the original text wherever nothing is saved. */
export async function readExchangeText(): Promise<ExchangeText> {
  const { rows } = await pool.query<{ key: string; value: unknown }>(
    'SELECT key, value FROM settings WHERE key = ANY($1)', [Object.values(EXCHANGE_KEYS)]);
  const s = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const updated = s[EXCHANGE_KEYS.policy_updated_at];
  return {
    policy:            text(s[EXCHANGE_KEYS.policy], EXCHANGE_DEFAULTS.policy),
    policy_updated_at: typeof updated === 'string' && updated ? updated : null,
    ack:               text(s[EXCHANGE_KEYS.ack], EXCHANGE_DEFAULTS.ack),
    product_line:      text(s[EXCHANGE_KEYS.product_line], EXCHANGE_DEFAULTS.product_line),
    reasons:           cleanReasons(s[EXCHANGE_KEYS.reasons]) ?? EXCHANGE_DEFAULTS.reasons,
  };
}

export interface FillVars { days: number | string; store: string; whatsapp: string }

/** "+918076664500" → { display: "+91 80766 64500", url: "https://wa.me/918076664500" } */
export function whatsappLink(number: string): { display: string; url: string } | null {
  const d = number.replace(/\D/g, '');
  if (d.length < 10) return null;
  const n = d.length === 10 ? `91${d}` : d;
  const local = n.slice(-10);
  return { display: `+${n.slice(0, n.length - 10)} ${local.slice(0, 5)} ${local.slice(5)}`, url: `https://wa.me/${n}` };
}

/** Fills {days}, {store} and {whatsapp} (as a link) into a piece of the wording. */
export function fillExchangeText(t: string, v: FillVars): string {
  const wa = whatsappLink(v.whatsapp);
  return t
    .replace(/\{days\}/g, String(v.days))
    .replace(/\{store\}/g, v.store)
    .replace(/\{whatsapp\}/g, wa ? `[${wa.display}](${wa.url})` : 'WhatsApp');
}

/** A reason's words: from the current list, else the original ones, else made from its code. */
export function reasonLabel(value: string, reasons: ExchangeReason[]): string {
  return reasons.find((r) => r.value === value)?.label
    ?? EXCHANGE_DEFAULTS.reasons.find((r) => r.value === value)?.label
    ?? value.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
}
