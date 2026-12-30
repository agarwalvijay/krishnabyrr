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
 *
 * Every few minutes the reconciler asks Razorpay about each pending order.
 * Authorized → mark it authorized and send the same notifications as
 * /verify-payment. Nothing paid after ABANDON_AFTER_MINUTES → cancel it and
 * return the stock.
 */

import Razorpay from 'razorpay';
import pool from '../db/client';
import { notifyNewOrder } from './notifications';
import { pushToCustomer } from './push';
import { sendOrderConfirmed } from './whatsapp';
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

    const { rows: [{ exists: alreadyRestored }] } = await client.query<{ exists: boolean }>(
      `SELECT EXISTS(SELECT 1 FROM inventory_log
                      WHERE order_id = $1 AND change_type = 'order_cancelled') AS exists`,
      [order.id],
    );
    if (!alreadyRestored) {
      for (const item of order.line_items) {
        const { rows: [prod] } = await client.query<{ stock_qty: number }>(
          'SELECT stock_qty FROM products WHERE id = $1 FOR UPDATE',
          [item.product_id],
        );
        if (!prod) continue;
        const qtyAfter = prod.stock_qty + item.quantity;
        await client.query(
          'UPDATE products SET stock_qty = $1, updated_at = NOW() WHERE id = $2',
          [qtyAfter, item.product_id],
        );
        await client.query(
          `INSERT INTO inventory_log (product_id, change_type, qty_before, qty_change, qty_after, reason, order_id)
           VALUES ($1, 'order_cancelled', $2, $3, $4, $5, $6)`,
          [item.product_id, prod.stock_qty, item.quantity, qtyAfter,
           `Order ${order.order_number} abandoned at checkout`, order.id],
        );
      }
    }

    if (order.coupon_code) {
      const { rowCount } = await client.query(
        'DELETE FROM coupon_redemptions WHERE order_id = $1',
        [order.id],
      );
      if (rowCount) {
        await client.query(
          `UPDATE coupons SET current_use_count = GREATEST(current_use_count - 1, 0), updated_at = NOW()
            WHERE LOWER(code) = LOWER($1)`,
          [order.coupon_code],
        );
      }
    }

    if (order.customer_id) {
      await client.query(
        `UPDATE customers
            SET total_orders   = GREATEST(total_orders - 1, 0),
                lifetime_value = GREATEST(lifetime_value - $1, 0),
                updated_at     = NOW()
          WHERE id = $2`,
        [parseFloat(order.total), order.customer_id],
      );
    }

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

// ── Reconciler ────────────────────────────────────────────────────────────────

const CHECK_AFTER_MINUTES   = 10;   // give the browser time to call /verify-payment itself
const ABANDON_AFTER_MINUTES = 120;  // long enough for a slow UPI approval or a retry
const INTERVAL_MS           = 5 * 60_000;

type PaymentLookup = (razorpayOrderId: string) => Promise<Array<{ id: string; status: string }>>;

/** One pass over pending Razorpay orders. Exported for tests. */
export async function reconcilePendingRazorpayOrders(
  fetchPayments?: PaymentLookup,
): Promise<{ authorized: number; expired: number }> {
  let lookup = fetchPayments;
  if (!lookup) {
    const rzp = getRazorpay();
    if (!rzp) return { authorized: 0, expired: 0 };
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
      if (!inFlight && Number(o.age_minutes) >= ABANDON_AFTER_MINUTES) {
        if (await expireAbandonedOrder(o.id)) expired++;
      }
    } catch (err) {
      console.error(`[reconciler] ${o.order_number}: check failed:`, err);
    }
  }

  return { authorized, expired };
}

let timer: NodeJS.Timeout | null = null;

export function startPaymentReconciler(): void {
  if (timer || process.env.NODE_ENV === 'test') return;
  const run = () => {
    reconcilePendingRazorpayOrders()
      .then(r => {
        if (r.authorized || r.expired) console.log(`[reconciler] authorized=${r.authorized} expired=${r.expired}`);
      })
      .catch(err => console.error('[reconciler] pass failed:', err));
  };
  // First pass shortly after boot, then every INTERVAL_MS.
  setTimeout(run, 30_000).unref();
  timer = setInterval(run, INTERVAL_MS);
  timer.unref();
}
