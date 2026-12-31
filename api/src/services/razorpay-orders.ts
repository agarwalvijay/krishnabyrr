/**
 * Razorpay order lifecycle helpers shared by the checkout routes and the
 * background payment reconciler.
 *
 * Why the reconciler exists: an order is created (and its stock taken) BEFORE
 * the customer pays. Two things used to go wrong after that:
 *
 *   1. The customer pays, but the browser never calls /verify-payment (tab
 *      closed, UPI app switch killed the page, network drop). The order stays
 *      'pending', the owner is never told, and because capture is manual the
 *      authorization silently refunds itself at Razorpay after 3 days (the
 *      manual capture timeout in the Razorpay Dashboard).
 *   2. The customer abandons the checkout. The order stays 'pending' forever
 *      and the stock it took (often a one-of-a-kind piece) never comes back.
 *   3. An authorized payment is never captured, and Razorpay refunds it when
 *      the capture window runs out (or it is captured in the Razorpay
 *      Dashboard instead of the admin). The order still says 'authorized'.
 *
 * Every few minutes the reconciler asks Razorpay about each pending order.
 * Authorized → mark it authorized and send the same notifications as
 * /verify-payment. Nothing paid after ABANDON_AFTER_MINUTES → cancel it and
 * return the stock. It also asks about each authorized order: refunded or
 * failed without capture → cancel it and give back what it took; captured
 * at Razorpay → mark it paid.
 *
 * An order still unpaid after REMIND_AFTER_MINUTES gets one WhatsApp reminder
 * (kb_complete_order) with a link back to it, unless the customer has placed
 * another order since.
 */

import Razorpay from 'razorpay';
import pool from '../db/client';
import { notifyNewOrder } from './notifications';
import { pushToCustomer } from './push';
import { sendOrderConfirmed, sendOrderCancelled, sendCompletePayment } from './whatsapp';
import { releaseOrderHolds } from './order-release';
import { createClaimToken } from './claim-token';

export function getRazorpay(): Razorpay | null {
  const keyId     = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) return null;
  return new Razorpay({ key_id: keyId, key_secret: keySecret });
}

// ── Mark authorized ───────────────────────────────────────────────────────────

/**
 * Moves a pending order to 'authorized' and fires the owner + customer
 * notifications. The UPDATE is conditional on payment_status = 'pending', so
 * concurrent callers (browser verify + reconciler) cannot both win: exactly
 * one gets the row back and notifies; the other gets null.
 */
export async function markRazorpayAuthorized(
  orderId: string,
  razorpayPaymentId: string,
): Promise<{ order_number: string } | null> {
  const { rows: [updated] } = await pool.query<{
    id: string; order_number: string; total: string; customer_id: string | null;
    line_items: Array<{ name: string; quantity: number }>;
    shipping_address: { name: string; phone: string; pincode: string };
    guest_email: string | null;
  }>(
    `UPDATE orders
        SET payment_status         = 'authorized',
            razorpay_payment_id    = $1,
            razorpay_authorized_at = NOW(),
            updated_at             = NOW()
      WHERE id = $2
        AND payment_status = 'pending'
      RETURNING id, order_number, total, customer_id, line_items, shipping_address, guest_email`,
    [razorpayPaymentId, orderId],
  );
  if (!updated) return null;

  // Notify owner — new order received, awaiting capture decision
  notifyNewOrder({
    orderNumber:     updated.order_number,
    total:           parseFloat(updated.total),
    itemCount:       updated.line_items.reduce((s, i) => s + i.quantity, 0),
    itemNames:       updated.line_items.map(i => i.name),
    customerName:    updated.shipping_address.name,
    customerContact: updated.guest_email ?? updated.shipping_address.phone,
    pincode:         updated.shipping_address.pincode,
    paymentMethod:   'razorpay',
  });

  // WhatsApp order confirmed to customer (with one-time claim token —
  // tapping the template button auto-creates/links their account).
  try {
    const claimToken = await createClaimToken(updated.id, updated.shipping_address.phone);
    sendOrderConfirmed({
      phone:       updated.shipping_address.phone,
      name:        updated.shipping_address.name,
      orderNumber: updated.order_number,
      total:       parseFloat(updated.total),
      claimToken,
    });
  } catch (err) {
    console.error(`[order ${updated.order_number}] order-confirmed WhatsApp failed:`, err);
  }

  // Push notification — fire-and-forget, only for logged-in customers
  if (updated.customer_id) {
    pushToCustomer(updated.customer_id, {
      title: 'Order Received!',
      body:  `Your order #${updated.order_number} is confirmed. We'll process it shortly.`,
      data:  { url: `/order/${updated.order_number}/confirmation` },
    }).catch(() => {});
  }

  return { order_number: updated.order_number };
}

// ── Expire abandoned ──────────────────────────────────────────────────────────

/**
 * Cancels a still-pending order that was never paid: returns its stock, gives
 * back the coupon use and reverses the customer's lifetime stats (all three
 * were taken when the order was created). Returns false if the order was no
 * longer pending, e.g. the customer paid at the last moment.
 */
export async function expireAbandonedOrder(orderId: string): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: [order] } = await client.query<{
      id: string; order_number: string; customer_id: string | null; total: string;
      coupon_code: string | null;
      line_items: Array<{ product_id: string; quantity: number }>;
    }>(
      `UPDATE orders
          SET payment_status     = 'failed',
              fulfillment_status = 'cancelled',
              admin_notes        = TRIM(BOTH E'\\n' FROM COALESCE(admin_notes, '') || E'\\n' ||
                                   'Auto-cancelled: checkout abandoned, no payment received.'),
              updated_at         = NOW()
        WHERE id = $1
          AND payment_status     = 'pending'
          AND fulfillment_status = 'unfulfilled'
        RETURNING id, order_number, customer_id, total::text, coupon_code, line_items`,
      [orderId],
    );
    if (!order) {
      await client.query('ROLLBACK');
      return false;
    }

    await releaseOrderHolds(client, order, { reason: `Order ${order.order_number} abandoned at checkout` });

    await client.query('COMMIT');
    console.log(`[reconciler] ${order.order_number} abandoned — cancelled and stock restored`);
    return true;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// ── Payment reminder ──────────────────────────────────────────────────────────

/**
 * Sends the one WhatsApp reminder for a still-unpaid order. The UPDATE claims
 * the reminder, so two passes cannot both send it. Skipped when the same phone
 * has placed an order since: that order is the one the customer is paying
 * for (or will get its own reminder). Returns false if nothing was sent.
 */
export async function sendPaymentReminder(orderId: string): Promise<boolean> {
  const { rows: [o] } = await pool.query<{
    id: string; order_number: string; total: string;
    shipping_address: { name?: string; phone?: string };
  }>(
    `UPDATE orders o
        SET payment_reminder_sent_at = NOW()
      WHERE o.id = $1
        AND o.payment_status     = 'pending'
        AND o.fulfillment_status = 'unfulfilled'
        AND o.payment_reminder_sent_at IS NULL
        AND COALESCE(o.shipping_address->>'phone', '') <> ''
        AND NOT EXISTS (
              SELECT 1 FROM orders n
               WHERE n.id <> o.id
                 AND n.created_at > o.created_at
                 AND n.shipping_address->>'phone' = o.shipping_address->>'phone')
      RETURNING o.id, o.order_number, o.total::text, o.shipping_address`,
    [orderId],
  );
  if (!o) return false;

  const phone = o.shipping_address.phone as string;
  const claimToken = await createClaimToken(o.id, phone);
  sendCompletePayment({
    phone,
    name:        o.shipping_address.name?.trim() || 'there',
    orderNumber: o.order_number,
    total:       parseFloat(o.total),
    claimToken,
  });
  console.log(`[reconciler] ${o.order_number}: payment reminder sent`);
  return true;
}

// ── Reconciler ────────────────────────────────────────────────────────────────

const CHECK_AFTER_MINUTES   = 10;   // give the browser time to call /verify-payment itself
const ABANDON_AFTER_MINUTES = 120;  // long enough for a slow UPI approval or a retry
const REMIND_AFTER_MINUTES  = 45;   // one WhatsApp reminder for an order still unpaid
const REMIND_UNTIL_MINUTES  = 100;  // too close to the auto-cancel: no reminder
const INTERVAL_MS           = 5 * 60_000;

type PaymentLookup = (razorpayOrderId: string) => Promise<Array<{ id: string; status: string }>>;

/** One pass over pending Razorpay orders. Exported for tests. */
export async function reconcilePendingRazorpayOrders(
  fetchPayments?: PaymentLookup,
): Promise<{ authorized: number; expired: number; reminded: number }> {
  let lookup = fetchPayments;
  if (!lookup) {
    const rzp = getRazorpay();
    if (!rzp) return { authorized: 0, expired: 0, reminded: 0 };
    lookup = async (id) => (await rzp.orders.fetchPayments(id)).items as Array<{ id: string; status: string }>;
  }

  const { rows } = await pool.query<{
    id: string; order_number: string; razorpay_order_id: string; age_minutes: number;
  }>(
    `SELECT id, order_number, razorpay_order_id,
            EXTRACT(EPOCH FROM (NOW() - created_at)) / 60 AS age_minutes
       FROM orders
      WHERE payment_method     = 'razorpay'
        AND payment_status     = 'pending'
        AND fulfillment_status = 'unfulfilled'
        AND razorpay_order_id IS NOT NULL
        AND created_at < NOW() - ($1::int * INTERVAL '1 minute')
      ORDER BY created_at
      LIMIT 50`,
    [CHECK_AFTER_MINUTES],
  );

  let authorized = 0;
  let expired    = 0;
  let reminded   = 0;

  for (const o of rows) {
    try {
      const payments = await lookup(o.razorpay_order_id);
      const paid = payments.find(p => p.status === 'authorized' || p.status === 'captured');

      if (paid) {
        if (paid.status === 'captured') {
          // Capture is manual (payment_capture: 0), so this should never happen.
          // Flag it for a human rather than guessing at amounts.
          console.warn(`[reconciler] ${o.order_number}: payment ${paid.id} is already CAPTURED at Razorpay — marking authorized; reconcile in the dashboard`);
        }
        if (await markRazorpayAuthorized(o.id, paid.id)) {
          authorized++;
          console.log(`[reconciler] ${o.order_number}: payment ${paid.id} found at Razorpay — marked authorized`);
        }
        continue;
      }

      // A payment still in flight (status 'created') means the customer is
      // mid-checkout right now: leave the order alone this round.
      const inFlight = payments.some(p => p.status === 'created');
      const age = Number(o.age_minutes);
      if (!inFlight && age >= ABANDON_AFTER_MINUTES) {
        if (await expireAbandonedOrder(o.id)) expired++;
      } else if (!inFlight && age >= REMIND_AFTER_MINUTES && age < REMIND_UNTIL_MINUTES) {
        if (await sendPaymentReminder(o.id)) reminded++;
      }
    } catch (err) {
      console.error(`[reconciler] ${o.order_number}: check failed:`, err);
    }
  }

  return { authorized, expired, reminded };
}

// ── Authorized orders ─────────────────────────────────────────────────────────

/** What the reconciler needs from Razorpay's payment record (amounts in paise). */
export interface RazorpayPaymentState {
  status: string;            // created | authorized | captured | refunded | failed
  captured: boolean;
  amount: number;
  amount_refunded?: number;
}

type PaymentFetch = (razorpayPaymentId: string) => Promise<RazorpayPaymentState>;

const appendNote = (n: number) =>
  `TRIM(BOTH E'\\n' FROM COALESCE(admin_notes, '') || E'\\n' || $${n}::text)`;

/**
 * Razorpay refunded (or failed) a payment that was never captured, so no
 * money was taken. An order not yet shipped is cancelled and gives back its
 * stock, coupon use and customer totals; the customer is told. A shipped one
 * only gets its payment marked voided and a note, for the owner to sort out.
 */
export async function voidUncapturedOrder(orderId: string, note: string): Promise<'cancelled' | 'flagged' | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [order] } = await client.query<{
      id: string; order_number: string; customer_id: string | null; total: string;
      coupon_code: string | null; fulfillment_status: string;
      line_items: Array<{ product_id: string; quantity: number }>;
      shipping_address: { name?: string; phone?: string } | null;
    }>(
      `SELECT id, order_number, customer_id, total::text, coupon_code, fulfillment_status, line_items, shipping_address
         FROM orders WHERE id = $1 AND payment_status = 'authorized' FOR UPDATE`,
      [orderId],
    );
    if (!order) { await client.query('ROLLBACK'); return null; }

    const shipped = order.fulfillment_status === 'fulfilled';
    if (shipped) {
      await client.query(
        `UPDATE orders SET payment_status = 'voided', admin_notes = ${appendNote(2)}, updated_at = NOW() WHERE id = $1`,
        [order.id, `${note} WARNING: the order was already shipped, so no payment was collected for it.`],
      );
    } else {
      await client.query(
        `UPDATE orders SET payment_status = 'voided', fulfillment_status = 'cancelled',
                admin_notes = ${appendNote(2)}, updated_at = NOW() WHERE id = $1`,
        [order.id, note],
      );
      await releaseOrderHolds(client, order, { reason: `Order ${order.order_number}: payment not captured, refunded by Razorpay` });
    }
    await client.query('COMMIT');

    if (!shipped) {
      // Razorpay sends the money back on its own; tell the customer why.
      const { rows: [cust] } = order.customer_id
        ? await pool.query<{ phone: string | null; name: string | null }>('SELECT phone, name FROM customers WHERE id = $1', [order.customer_id])
        : { rows: [undefined] };
      const phone = cust?.phone ?? order.shipping_address?.phone;
      if (phone) {
        sendOrderCancelled({
          phone,
          name: cust?.name ?? order.shipping_address?.name ?? '',
          orderNumber: order.order_number,
          refundAmount: parseFloat(order.total),
        });
      }
      if (order.customer_id) {
        pushToCustomer(order.customer_id, {
          title: 'Order cancelled',
          body: `Order ${order.order_number} was cancelled and your payment is on its way back to you.`,
          data: { type: 'order_cancelled', orderNumber: order.order_number },
        }).catch(() => {});
      }
    }
    console.log(`[reconciler] ${order.order_number}: payment refunded by Razorpay before capture — ${shipped ? 'flagged (already shipped)' : 'order cancelled, stock restored'}`);
    return shipped ? 'flagged' : 'cancelled';
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** The payment was captured at Razorpay (e.g. in its Dashboard): record it. */
async function markCapturedAtRazorpay(orderId: string, p: RazorpayPaymentState): Promise<boolean> {
  const captured = p.amount / 100;
  const refunded = (p.amount_refunded ?? 0) / 100;
  const { rowCount } = await pool.query(
    `UPDATE orders
        SET payment_status  = $2,
            captured_amount = $3,
            refunded_amount = GREATEST(COALESCE(refunded_amount, 0), $4),
            admin_notes     = ${appendNote(5)},
            updated_at      = NOW()
      WHERE id = $1 AND payment_status = 'authorized'`,
    [orderId, refunded >= captured ? 'refunded' : 'paid', captured, refunded,
     'Payment captured in the Razorpay Dashboard, not here; recorded automatically.'],
  );
  return (rowCount ?? 0) > 0;
}

/** One pass over authorized Razorpay orders. Exported for tests. */
export async function reconcileAuthorizedRazorpayOrders(
  fetchPayment?: PaymentFetch,
): Promise<{ voided: number; captured: number }> {
  let lookup = fetchPayment;
  if (!lookup) {
    const rzp = getRazorpay();
    if (!rzp) return { voided: 0, captured: 0 };
    lookup = async (id) => (await rzp.payments.fetch(id)) as unknown as RazorpayPaymentState;
  }

  const { rows } = await pool.query<{ id: string; order_number: string; razorpay_payment_id: string }>(
    `SELECT id, order_number, razorpay_payment_id
       FROM orders
      WHERE payment_method      = 'razorpay'
        AND payment_status      = 'authorized'
        AND razorpay_payment_id IS NOT NULL
      ORDER BY created_at
      LIMIT 100`,
  );

  let voided = 0;
  let captured = 0;
  for (const o of rows) {
    try {
      const p = await lookup(o.razorpay_payment_id);
      if (p.captured || p.status === 'captured') {
        if (await markCapturedAtRazorpay(o.id, p)) captured++;
      } else if (p.status === 'refunded' || p.status === 'failed') {
        const note = p.status === 'refunded'
          ? 'Auto-cancelled: the payment was not captured in time, so Razorpay refunded it to the customer.'
          : 'Auto-cancelled: Razorpay reports the payment as failed.';
        if (await voidUncapturedOrder(o.id, note)) voided++;
      }
    } catch (err) {
      console.error(`[reconciler] ${o.order_number}: authorized check failed:`, err);
    }
  }
  return { voided, captured };
}

let timer: NodeJS.Timeout | null = null;

export function startPaymentReconciler(): void {
  if (timer || process.env.NODE_ENV === 'test') return;
  const run = () => {
    reconcilePendingRazorpayOrders()
      .then(r => {
        if (r.authorized || r.expired || r.reminded) console.log(`[reconciler] authorized=${r.authorized} expired=${r.expired} reminded=${r.reminded}`);
      })
      .catch(err => console.error('[reconciler] pass failed:', err))
      .then(() => reconcileAuthorizedRazorpayOrders())
      .then(r => {
        if (r && (r.voided || r.captured)) console.log(`[reconciler] voided=${r.voided} captured=${r.captured}`);
      })
      .catch(err => console.error('[reconciler] authorized pass failed:', err));
  };
  // First pass shortly after boot, then every INTERVAL_MS.
  setTimeout(run, 30_000).unref();
  timer = setInterval(run, INTERVAL_MS);
  timer.unref();
}
