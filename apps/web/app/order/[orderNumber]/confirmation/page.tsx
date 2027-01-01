'use client';

import { useEffect, useState } from 'react';
import { useParams, useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { apiClient, formatINR } from '@/lib/api';
import { useIsLoggedIn } from '@/contexts/AuthContext';
import { payWithRazorpay, type RazorpayPayment } from '@/lib/razorpay';

// ── Types ──────────────────────────────────────────────────────────────────────

interface LineItem {
  product_id: string;
  name:        string;
  sku:         string;
  unit_price:  number;
  quantity:    number;
  line_total:  number;
  gst_rate:    number;
}

interface ShippingAddress {
  name:    string;
  phone:   string;
  line1:   string;
  line2?:  string;
  city:    string;
  state:   string;
  pincode: string;
  country: string;
}

interface PolicySnapshot {
  exchange_window_days: number;
  exchange_active:      boolean;
}

interface Order {
  id:                      string;
  order_number:            string;
  customer_id:             string | null;
  guest_email:             string | null;
  line_items:              LineItem[];
  subtotal:                number;
  discount_amount:         number;
  coupon_code:             string | null;
  shipping_amount:         number;
  gst_amount:              number;
  total:                   number;
  shipping_address:        ShippingAddress;
  payment_status:          string;
  payment_method:          string | null;
  fulfillment_status:      string;
  exchange_eligible_until: string | null;
  policy_snapshot:         PolicySnapshot;
  created_at:              string;
}

interface Settings {
  whatsapp_number?: string;
}

// ── Component ──────────────────────────────────────────────────────────────────

export default function ConfirmationPage() {
  const params       = useParams<{ orderNumber: string }>();
  const searchParams = useSearchParams();
  const router       = useRouter();
  const isLoggedIn   = useIsLoggedIn();

  // A guest opens the order with its private pass (t), or with the order's
  // email in links made before the pass.
  const guestToken   = searchParams.get('t') ?? undefined;
  const guestEmail   = searchParams.get('email') ?? undefined;
  const guestAccess: Record<string, string> = guestToken ? { token: guestToken } : guestEmail ? { email: guestEmail } : {};
  const guestQuery   = new URLSearchParams(guestAccess).toString();
  const orderNumber  = params.orderNumber.toUpperCase();

  const [order, setOrder]           = useState<Order | null>(null);
  const [settings, setSettings]     = useState<Settings>({});
  const [loading, setLoading]       = useState(true);
  const [awaitingPhonePe, setAwaitingPhonePe] = useState(false);
  const [reloadKey, setReloadKey]   = useState(0);
  const [paying, setPaying]         = useState(false);
  const [payError, setPayError]     = useState<string | null>(null);

  useEffect(() => {
    let pollTimer: ReturnType<typeof setTimeout> | null = null;

    async function load(isRetry = false) {
      try {
        const [orderRes, settingsRes] = await Promise.all([
          apiClient.get<{ data: Order }>(
            `/orders/${orderNumber}${guestQuery ? `?${guestQuery}` : ''}`,
          ),
          isRetry
            ? Promise.resolve(null)
            : apiClient.get<{ data: Settings }>('/settings/public').catch(() => null),
        ]);

        const fetchedOrder = orderRes.data.data;
        setOrder(fetchedOrder);
        if (settingsRes) {
          setSettings((settingsRes as { data: { data: Settings } }).data.data ?? {});
        }

        // PhonePe payments: poll until callback confirms payment (up to ~20s)
        if (
          fetchedOrder.payment_method === 'phonepe' &&
          fetchedOrder.payment_status === 'pending'
        ) {
          setAwaitingPhonePe(true);
          pollTimer = setTimeout(() => load(true), 3000);
        } else {
          setAwaitingPhonePe(false);
        }
      } catch {
        if (!isRetry) router.replace('/');
      } finally {
        if (!isRetry) setLoading(false);
      }
    }

    load(reloadKey > 0);
    return () => { if (pollTimer) clearTimeout(pollTimer); };
  }, [orderNumber, guestQuery, router, reloadKey]);

  // Re-opens Razorpay for an order whose checkout modal was closed unpaid.
  async function completePayment() {
    if (!order) return;
    setPaying(true);
    setPayError(null);
    try {
      const res = await apiClient.post<{ data: { payment: RazorpayPayment } }>(
        `/orders/${orderNumber}/pay`,
        guestAccess,
      );
      const outcome = await payWithRazorpay({
        orderNumber,
        payment: res.data.data.payment,
        prefill: {
          name:    order.shipping_address.name,
          email:   order.guest_email ?? undefined,
          contact: order.shipping_address.phone,
        },
      });
      if (outcome !== 'dismissed') setReloadKey(k => k + 1);
    } catch (err: unknown) {
      const e = err as { response?: { data?: { error?: { message?: string } } } };
      setPayError(e?.response?.data?.error?.message ?? 'Could not start the payment. Please try again.');
      setReloadKey(k => k + 1);
    } finally {
      setPaying(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-t-transparent rounded-full animate-spin" style={{ borderColor: 'var(--kb-teal)' }} />
      </div>
    );
  }

  if (!order) return null;

  const isGuest        = !order.customer_id;
  const isCancelled    = order.fulfillment_status === 'cancelled';
  const awaitingRazorpay = !isCancelled
    && order.payment_method === 'razorpay'
    && order.payment_status === 'pending';
  const whatsappNumber = settings.whatsapp_number?.replace(/\D/g, '');
  const phone          = order.shipping_address.phone;

  const deliveryEta =
    order.shipping_address.pincode.startsWith('11') ||
    ['110','111','112','122','123','124','201','202','203','204','205','206','207','208'].includes(order.shipping_address.pincode.slice(0, 3))
      ? '2–3 business days'
      : '5–7 business days';

  return (
    <div className="min-h-screen py-10 px-4" style={{ background: 'var(--kb-cream)' }}>
      <div className="max-w-[600px] mx-auto space-y-6">

        {/* PhonePe payment pending banner */}
        {awaitingPhonePe && (
          <div className="rounded-2xl p-4 flex items-center gap-3 text-sm"
            style={{ background: 'rgba(200,151,26,0.08)', border: '1px solid rgba(200,151,26,0.3)', color: 'var(--kb-charcoal)' }}>
            <div className="w-5 h-5 border-2 border-t-transparent rounded-full animate-spin flex-shrink-0"
              style={{ borderColor: 'var(--kb-gold)' }} />
            Confirming your PhonePe payment…
          </div>
        )}

        {/* Header */}
        <div className="bg-white rounded-2xl p-8 shadow-sm text-center space-y-4">
          {awaitingRazorpay ? (
            <>
              <div className="mx-auto w-16 h-16 rounded-full flex items-center justify-center" style={{ background: 'rgba(200,151,26,0.12)' }}>
                <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24" style={{ color: 'var(--kb-gold)' }}>
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l2.5 2.5M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </div>
              <h1 className="font-display text-4xl font-semibold" style={{ color: 'var(--kb-charcoal)' }}>
                Payment not completed
              </h1>
              <p className="text-base" style={{ color: 'var(--kb-muted)' }}>
                {order.shipping_address.name}, your items are reserved for a short while. Complete the payment to confirm your order.
              </p>
              <button
                type="button"
                onClick={completePayment}
                disabled={paying}
                className="w-full sm:w-auto px-8 py-3 rounded-xl text-white font-semibold disabled:opacity-60"
                style={{ background: 'var(--kb-teal)' }}
              >
                {paying ? 'Opening payment…' : `Complete payment · ${formatINR(Number(order.total))}`}
              </button>
              {payError && <p className="text-sm" style={{ color: 'var(--kb-error, #b42318)' }}>{payError}</p>}
            </>
          ) : isCancelled ? (
            <>
              <h1 className="font-display text-4xl font-semibold" style={{ color: 'var(--kb-charcoal)' }}>
                Order cancelled
              </h1>
              <p className="text-base" style={{ color: 'var(--kb-muted)' }}>
                {order.payment_status === 'failed'
                  ? 'No payment was received for this order, so it has been cancelled. You can place it again from the shop.'
                  : 'This order has been cancelled. WhatsApp us if you have any questions.'}
              </p>
            </>
          ) : (
            <>
              {/* Checkmark */}
              <div className="mx-auto w-16 h-16 rounded-full flex items-center justify-center" style={{ background: 'rgba(39,174,96,0.1)' }}>
                <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24" style={{ color: 'var(--kb-success)' }}>
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                </svg>
              </div>

              <h1 className="font-display text-4xl font-semibold" style={{ color: 'var(--kb-charcoal)' }}>
                Order Confirmed!
              </h1>
              <p className="text-base" style={{ color: 'var(--kb-muted)' }}>
                Thank you, {order.shipping_address.name}
              </p>
            </>
          )}

          {/* Order number chip */}
          <div className="inline-block px-4 py-1.5 rounded-full border font-mono text-sm font-medium"
            style={{ borderColor: 'var(--kb-gold)', color: 'var(--kb-gold)' }}>
            #{order.order_number}
          </div>
        </div>

        {/* What Happens Next */}
        {!awaitingRazorpay && !isCancelled && (
        <div className="rounded-2xl p-6 space-y-4" style={{ background: 'rgba(26,107,107,0.06)', border: '1px solid rgba(26,107,107,0.15)' }}>
          <h2 className="font-semibold text-base" style={{ color: 'var(--kb-teal)' }}>What happens next?</h2>
          <ol className="space-y-3">
            {(order.payment_status === 'paid'
              ? [
                  'Payment received — your order is confirmed',
                  'We\'ll carefully pack and dispatch your order',
                  `Delivery: ${deliveryEta}`,
                  'You\'ll receive tracking details once shipped',
                ]
              : order.payment_status === 'authorized'
              ? [
                  'Your payment is authorized and funds are reserved',
                  'We\'ll review and confirm your order within 1 business day',
                  'Once confirmed we\'ll dispatch — your card is only charged then',
                  `Delivery: ${deliveryEta}`,
                ]
              : order.payment_method === 'phonepe'
              ? [
                  'Your PhonePe payment is being confirmed',
                  'This page will update automatically once confirmed',
                  'We\'ll pack and dispatch your order once payment clears',
                  `Delivery: ${deliveryEta}`,
                ]
              : [
                  'We\'ll review your order shortly',
                  `We'll WhatsApp you at ${phone} with payment instructions`,
                  'Once payment is confirmed, we\'ll dispatch your order',
                  `Delivery: ${deliveryEta}`,
                ]
            ).map((step, i) => (
              <li key={i} className="flex items-start gap-3 text-sm" style={{ color: 'var(--kb-charcoal)' }}>
                <span
                  className="w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold text-white flex-shrink-0"
                  style={{ background: 'var(--kb-teal)' }}
                >
                  {i + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
        </div>
        )}

        {/* Order Details (collapsible) */}
        <details open className="bg-white rounded-2xl shadow-sm overflow-hidden">
          <summary className="flex items-center justify-between px-6 py-4 cursor-pointer font-medium" style={{ color: 'var(--kb-charcoal)' }}>
            <span>Order Details</span>
            <span className="text-sm font-normal" style={{ color: 'var(--kb-muted)' }}>{formatINR(Number(order.total))}</span>
          </summary>
          <div className="px-6 pb-6 space-y-4">
            {/* Items */}
            <div className="space-y-2">
              {order.line_items.map((item, i) => (
                <div key={i} className="flex justify-between text-sm">
                  <span style={{ color: 'var(--kb-charcoal)' }}>
                    {item.name} × {item.quantity}
                  </span>
                  <span style={{ color: 'var(--kb-charcoal)' }}>{formatINR(item.line_total)}</span>
                </div>
              ))}
            </div>
            <div className="border-t border-gray-100 pt-3 space-y-1.5">
              <div className="flex justify-between text-sm">
                <span style={{ color: 'var(--kb-muted)' }}>
                  Subtotal <span className="text-xs">(incl. GST)</span>
                </span>
                <span>{formatINR(Number(order.subtotal))}</span>
              </div>
              {Number(order.gst_amount) > 0 && (
                <div className="flex justify-between text-xs pl-3">
                  <span style={{ color: 'var(--kb-muted)' }}>of which GST</span>
                  <span style={{ color: 'var(--kb-muted)' }}>{formatINR(Number(order.gst_amount))}</span>
                </div>
              )}
              {Number(order.discount_amount) > 0 && (
                <div className="flex justify-between text-sm">
                  <span style={{ color: 'var(--kb-success)' }}>{order.coupon_code}</span>
                  <span style={{ color: 'var(--kb-success)' }}>−{formatINR(Number(order.discount_amount))}</span>
                </div>
              )}
              <div className="flex justify-between text-sm">
                <span style={{ color: 'var(--kb-muted)' }}>Shipping</span>
                <span>{Number(order.shipping_amount) === 0 ? 'Free' : formatINR(Number(order.shipping_amount))}</span>
              </div>
              <div className="flex justify-between text-sm font-bold border-t border-gray-100 pt-2">
                <span>Total</span>
                <span>{formatINR(Number(order.total))}</span>
              </div>
            </div>
            {/* Shipping address */}
            <div className="pt-2 text-sm" style={{ color: 'var(--kb-muted)' }}>
              <p className="font-medium mb-1" style={{ color: 'var(--kb-charcoal)' }}>Shipping to</p>
              <p>{order.shipping_address.name}</p>
              <p>{order.shipping_address.line1}{order.shipping_address.line2 ? `, ${order.shipping_address.line2}` : ''}</p>
              <p>{order.shipping_address.city}, {order.shipping_address.state} – {order.shipping_address.pincode}</p>
            </div>
          </div>
        </details>

        {/* Invoice availability note (PDF is released after shipping) */}
        <div className="bg-white rounded-2xl p-4 shadow-sm text-sm flex items-start gap-3" style={{ color: 'var(--kb-muted)' }}>
          <svg className="w-5 h-5 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5} style={{ color: 'var(--kb-teal)' }}>
            <path strokeLinecap="round" strokeLinejoin="round"
              d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
          </svg>
          <p>
            <strong style={{ color: 'var(--kb-charcoal)' }}>Tax invoice</strong> will be available
            for download in your account once your order ships. We'll notify you via WhatsApp.
          </p>
        </div>

        {/* Exchange Policy Note */}
        <div className="bg-white rounded-2xl p-5 shadow-sm text-sm space-y-1" style={{ color: 'var(--kb-charcoal)' }}>
          <p className="font-medium">Exchange Policy</p>
          <p style={{ color: 'var(--kb-muted)' }}>
            Exchange window: <strong>{order.policy_snapshot.exchange_window_days} days</strong> from delivery
          </p>
          <p style={{ color: 'var(--kb-muted)' }}>
            For a defect or the wrong item. Keep the tags and original packaging, and ask from My Account → Orders or on WhatsApp.
          </p>
        </div>

        {/* Account creation prompt (guests only) */}
        {isGuest && !isLoggedIn && (
          <div className="rounded-2xl p-6 border" style={{ borderColor: 'rgba(26,107,107,0.3)', background: 'rgba(26,107,107,0.04)' }}>
            <h3 className="font-semibold mb-1" style={{ color: 'var(--kb-charcoal)' }}>
              Track your order easily
            </h3>
            <p className="text-sm mb-4" style={{ color: 'var(--kb-muted)' }}>
              Create a free account — once you verify your WhatsApp number, your order is linked automatically.
            </p>
            <div className="flex flex-col sm:flex-row gap-3">
              <Link
                href={`/account/register?${new URLSearchParams({
                  phone: order.shipping_address.phone ?? '',
                  ...(order.guest_email ? { email: order.guest_email } : {}),
                  order: orderNumber,
                })}`}
                className="flex-1 text-center py-2.5 px-4 rounded-xl text-white text-sm font-medium"
                style={{ background: 'var(--kb-teal)' }}
              >
                Create Account
              </Link>
              <Link
                href={`/account/login?redirect=/account`}
                className="flex-1 text-center py-2.5 px-4 rounded-xl text-sm font-medium border"
                style={{ color: 'var(--kb-teal)', borderColor: 'var(--kb-teal)' }}
              >
                Sign In
              </Link>
            </div>
          </div>
        )}

        {/* Footer actions */}
        <div className="space-y-3">
          <Link
            href="/shop"
            className="block w-full text-center py-3.5 rounded-2xl text-white font-semibold"
            style={{ background: 'var(--kb-teal)' }}
          >
            Continue Shopping
          </Link>
          {whatsappNumber && (
            <a
              href={`https://wa.me/${whatsappNumber}`}
              target="_blank"
              rel="noopener noreferrer"
              className="block w-full text-center py-3 text-sm font-medium underline"
              style={{ color: 'var(--kb-teal)' }}
            >
              WhatsApp Us
            </a>
          )}
        </div>

      </div>
    </div>
  );
}
