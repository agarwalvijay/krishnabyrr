// Razorpay Checkout, shared by the checkout page (first attempt) and the order
// confirmation page ("Complete payment" after the modal was closed).

import { apiClient } from '@/lib/api';

// ── Types (minimal) ───────────────────────────────────────────────────────────
interface RazorpayOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  prefill?: { name?: string; email?: string; contact?: string };
  theme?: { color?: string };
  handler: (response: { razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string }) => void;
  modal?: { ondismiss?: () => void };
}
declare global {
  interface Window { Razorpay: new (options: RazorpayOptions) => { open: () => void }; }
}

export interface RazorpayPayment {
  key_id:            string;
  razorpay_order_id: string;
  amount:            number;
  currency?:         string;
  name?:             string;
  description?:      string;
}

// ── Lazy loader ───────────────────────────────────────────────────────────────
// Only injects the script when the shopper actually goes to pay.
export function loadRazorpay(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof window.Razorpay !== 'undefined') { resolve(); return; }
    const existing = document.querySelector('script[src*="checkout.razorpay.com"]');
    if (existing) {
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () => reject(new Error('Razorpay failed to load')));
      return;
    }
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.onload = () => resolve();
    s.onerror = () => { s.remove(); reject(new Error('Razorpay failed to load')); };
    document.head.appendChild(s);
  });
}

/**
 * Opens the Razorpay modal for an order and verifies the result with the API.
 * Resolves with the outcome once the modal is done:
 *   'paid'       — signature verified, order is authorized
 *   'unverified' — Razorpay reported success but our verify call failed
 *                  (the server-side reconciler will still pick it up)
 *   'dismissed'  — the shopper closed the modal without paying
 */
export async function payWithRazorpay(params: {
  orderNumber: string;
  payment:     RazorpayPayment;
  prefill?:    { name?: string; email?: string; contact?: string };
}): Promise<'paid' | 'unverified' | 'dismissed'> {
  await loadRazorpay();
  const { orderNumber, payment, prefill } = params;

  return new Promise((resolve) => {
    const rzp = new window.Razorpay({
      key:         payment.key_id,
      amount:      payment.amount,
      currency:    payment.currency ?? 'INR',
      name:        payment.name ?? "Krishna's Bliss",
      description: payment.description ?? `Order ${orderNumber}`,
      order_id:    payment.razorpay_order_id,
      prefill,
      theme: { color: '#1a6b6b' },
      handler: async (response) => {
        try {
          await apiClient.post(`/orders/${orderNumber}/verify-payment`, {
            razorpay_order_id:   response.razorpay_order_id,
            razorpay_payment_id: response.razorpay_payment_id,
            razorpay_signature:  response.razorpay_signature,
          });
          resolve('paid');
        } catch {
          resolve('unverified');
        }
      },
      modal: { ondismiss: () => resolve('dismissed') },
    });
    rzp.open();
  });
}
