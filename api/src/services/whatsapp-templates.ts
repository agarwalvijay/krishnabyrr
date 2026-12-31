/**
 * What each WhatsApp template says, for showing sent messages in the admin.
 * The bodies match the copy approved in Meta (see whatsapp.ts); {{n}} is the
 * n-th body value saved with the message. Button values (the login,
 * verify-phone and claim-order links) are never saved: anyone holding one
 * could use it.
 */

export interface TemplateInfo {
  label: string;
  /** Who it goes to: the customer, or the shop's owner (OWNER_PHONE). */
  to: 'customer' | 'owner';
  body: string;
  /** The message also carried a link button, not saved. */
  link?: string;
}

export const TEMPLATES: Record<string, TemplateInfo> = {
  kb_verify_phone: {
    label: 'Verify phone', to: 'customer', link: 'Verify Phone',
    body: "Hi {{1}}! Tap the button below to verify your phone number for your Krishna's Bliss account. This link expires in 30 minutes.",
  },
  kb_login_link: {
    label: 'Sign-in link', to: 'customer', link: 'Sign In',
    body: "Hi {{1}}! Tap the button below to sign in to your Krishna's Bliss account. This link expires in 15 minutes. If you didn't request this, ignore this message.",
  },
  kb_order_conf: {
    label: 'Order confirmed', to: 'customer', link: 'View order',
    body: "Hi {{1}}! Your order *{{2}}* for ₹{{3}} is confirmed. We'll notify you when it ships.",
  },
  kb_complete_order: {
    label: 'Payment reminder', to: 'customer', link: 'Complete Payment',
    body: "Hi {{1}}, your Krishna's Bliss order {{2}} for ₹{{3}} is waiting for payment. We are holding your pieces for a little while; tap below to complete payment.",
  },
  kb_payment_fail: {
    label: 'Payment failed', to: 'customer',
    body: "Hi {{1}}, your payment for order {{2}} didn't go through. Please try again or contact us on WhatsApp.",
  },
  kb_order_shipped: {
    label: 'Order shipped', to: 'customer',
    body: 'Hi {{1}}! Your order {{2}} has been shipped via {{3}}. Tracking: {{4}}',
  },
  kb_order_cancelled: {
    label: 'Order cancelled', to: 'customer',
    body: 'Hi {{1}}, your order {{2}} has been cancelled.{{3}}',
  },
  kb_refund_initiated: {
    label: 'Refund started', to: 'customer',
    body: 'Hi {{1}}, your refund of ₹{{2}} for order {{3}} has been initiated. It will reflect in 5–7 business days.',
  },
  kb_password_changed: {
    label: 'Password changed', to: 'customer',
    body: "Hi {{1}}, your Krishna's Bliss account password was recently changed. If this wasn't you, contact us immediately on WhatsApp.",
  },
  kb_exchange_received: {
    label: 'Exchange received', to: 'customer',
    body: "Hi {{1}}! Your exchange request *{{2}}* has been received. We'll review it and contact you within 24-48 hours.",
  },
  kb_exchange_appr: {
    label: 'Exchange approved', to: 'customer',
    body: 'Hi {{1}}! Your exchange request {{2}} has been approved. Please ship your item within 2 days.',
  },
  kb_exchange_rejected: {
    label: 'Exchange declined', to: 'customer',
    body: "Hi {{1}}, regarding your exchange request {{2}}: we're unable to process it.{{3}} If you have questions, please message us on WhatsApp.",
  },
  kb_exchange_done: {
    label: 'Exchange completed', to: 'customer',
    body: "Hi {{1}}! Your exchange {{2}} is complete. The replacement has been dispatched. Thank you for shopping with Krishna's Bliss!",
  },
  kb_owner_new_order: {
    label: 'New order alert', to: 'owner',
    body: 'New order *{{1}}* received!\n\n{{2}}\n\nCustomer: {{3}}\nPayment: {{4}}',
  },
  kb_owner_exchange: {
    label: 'New exchange alert', to: 'owner',
    body: 'New exchange request {{1}} for order number {{2}} received! {{3}}. We will provide an update soon.',
  },
};

export function templateInfo(name: string): TemplateInfo {
  return TEMPLATES[name] ?? { label: name, to: name.startsWith('kb_owner_') ? 'owner' : 'customer', body: '' };
}

/** The message as the person read it, or null when its values were not saved. */
export function messageText(name: string, params: unknown): string | null {
  const t = TEMPLATES[name];
  if (!t || !Array.isArray(params)) return null;
  return t.body.replace(/\{\{(\d+)\}\}/g, (_, n: string) => String(params[Number(n) - 1] ?? ''));
}
