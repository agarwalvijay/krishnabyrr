// Covers the access-control hardening and the abandoned/unconfirmed Razorpay
// checkout recovery: order linking only on proven phone ownership, login
// throttling, profile phone changes,
// the resume-payment endpoint and the background reconciler.

import request from 'supertest';
import jwt from 'jsonwebtoken';
import { Pool } from 'pg';

jest.mock('razorpay', () => jest.fn().mockImplementation(() => ({})));

import app from '../app';
import { createTestPool } from '../db/client';
import { closeRedis, getRedisClient } from '../redis';
import { reconcilePendingRazorpayOrders, reconcileAuthorizedRazorpayOrders } from '../services/razorpay-orders';

const JWT_SECRET = process.env.JWT_SECRET as string;
const PREFIX = 'KB-SEC-';

let db: Pool;
let productId: string;

function customerToken(id: string, phone: string | null = null): string {
  return jwt.sign({ id, email: null, name: 'T', phone, sub: 'customer' }, JWT_SECRET, { expiresIn: '1h' });
}

async function insertCustomer(fields: { email?: string | null; phone?: string | null; verified?: boolean }) {
  const { rows: [c] } = await db.query<{ id: string }>(
    `INSERT INTO customers (email, name, phone, phone_verified) VALUES ($1, 'Sec Test', $2, $3) RETURNING id`,
    [fields.email ?? null, fields.phone ?? null, fields.verified ?? false],
  );
  return c.id;
}

async function insertGuestOrder(o: {
  suffix: string; email?: string; phone?: string;
  paymentStatus?: string; minutesAgo?: number; coupon?: string | null;
  customerId?: string | null;
}) {
  const phone = o.phone ?? '9000000001';
  const { rows: [order] } = await db.query<{ id: string }>(
    `INSERT INTO orders (
       order_number, customer_id, guest_email, guest_phone, line_items, subtotal, discount_amount,
       shipping_amount, gst_amount, total, payment_status, payment_method, fulfillment_status,
       shipping_address, policy_snapshot, razorpay_order_id, coupon_code, created_at
     ) VALUES ($1, $2, $3, $4, $5, 1000, 0, 0, 0, 1000, $6, 'razorpay', 'unfulfilled',
               $7, '{}', $8, $9, NOW() - ($10::int * INTERVAL '1 minute'))
     RETURNING id`,
    [
      PREFIX + o.suffix, o.customerId ?? null, o.email ?? 'victim@sec.test', phone,
      JSON.stringify([{ product_id: productId, quantity: 1, name: 'Sec Product' }]),
      o.paymentStatus ?? 'pending',
      JSON.stringify({ name: 'Victim', phone, pincode: '110001', line1: 'x', city: 'y', state: 'z' }),
      `order_${o.suffix}`, o.coupon ?? null, o.minutesAgo ?? 0,
    ],
  );
  return order.id;
}

async function cleanup() {
  await db.query(`DELETE FROM coupon_redemptions WHERE order_id IN (SELECT id FROM orders WHERE order_number LIKE '${PREFIX}%')`);
  await db.query(`DELETE FROM inventory_log WHERE order_id IN (SELECT id FROM orders WHERE order_number LIKE '${PREFIX}%')`);
  await db.query(`DELETE FROM orders WHERE order_number LIKE '${PREFIX}%'`);
  await db.query(`DELETE FROM coupons WHERE code = 'SECTEST'`);
  await db.query(`DELETE FROM customers WHERE name = 'Sec Test' OR email LIKE '%@sec.test'`);
  const redis = await getRedisClient();
  const keys = await redis.keys('rl:*');
  if (keys.length) await redis.del(keys);
}

beforeAll(async () => {
  process.env.RAZORPAY_KEY_ID = 'rzp_test_key';
  process.env.RAZORPAY_KEY_SECRET = 'test-razorpay-secret';
  db = createTestPool();
  await db.query(`
    INSERT INTO products (name, slug, sku, mrp, stock_qty, status)
    VALUES ('Sec Product', 'sec-product', 'SEC-SKU', 1000, 3, 'active')
    ON CONFLICT (sku) DO UPDATE SET status = 'active', stock_qty = 3
  `);
  const { rows: [p] } = await db.query<{ id: string }>(`SELECT id FROM products WHERE sku = 'SEC-SKU'`);
  productId = p.id;
});

beforeEach(async () => {
  await cleanup();
  await db.query(`UPDATE products SET stock_qty = 3, status = 'active' WHERE id = $1`, [productId]);
});

afterAll(async () => {
  await cleanup();
  await db.query(`UPDATE products SET status = 'draft' WHERE id = $1`, [productId]);
  await db.end();
  await closeRedis();
});

// ── Order linking ─────────────────────────────────────────────────────────────

describe('guest order linking', () => {
  it('registering with someone else\'s email does NOT expose their guest orders', async () => {
    await insertGuestOrder({ suffix: 'LINK1', email: 'victim@sec.test', phone: '9000000001' });

    const reg = await request(app).post('/api/auth/register').send({
      name: 'Attacker', email: 'victim@sec.test', phone: '9000000099',
    });
    expect(reg.status).toBe(201);

    const orders = await request(app).get('/api/orders')
      .set('Authorization', `Bearer ${reg.body.data.token}`);
    expect(orders.status).toBe(200);
    expect(orders.body.data).toHaveLength(0);
  });

  it('link-order requires a logged-in customer', async () => {
    const res = await request(app).post('/api/auth/link-order')
      .send({ orderNumber: PREFIX + 'LINK1', email: 'victim@sec.test' });
    expect(res.status).toBe(401);
  });

  it('link-order refuses until the phone is verified, then links orders on that phone', async () => {
    await insertGuestOrder({ suffix: 'LINK2', phone: '9000000002' });
    const id = await insertCustomer({ email: 'owner@sec.test', phone: '9000000002', verified: false });

    const before = await request(app).post('/api/auth/link-order')
      .set('Authorization', `Bearer ${customerToken(id)}`)
      .send({ orderNumber: PREFIX + 'LINK2' });
    expect(before.body.data).toEqual({ linked: false, reason: 'PHONE_NOT_VERIFIED' });

    await db.query('UPDATE customers SET phone_verified = true WHERE id = $1', [id]);
    const after = await request(app).post('/api/auth/link-order')
      .set('Authorization', `Bearer ${customerToken(id)}`)
      .send({ orderNumber: PREFIX + 'LINK2' });
    expect(after.body.data.linked).toBe(true);

    const { rows: [c] } = await db.query('SELECT total_orders FROM customers WHERE id = $1', [id]);
    expect(c.total_orders).toBe(1);
  });
});

// ── Login throttling ──────────────────────────────────────────────────────────

describe('login throttling', () => {
  it('blocks a customer account after 10 failed passwords', async () => {
    for (let i = 0; i < 10; i++) {
      const r = await request(app).post('/api/auth/login')
        .send({ identifier: 'nobody@sec.test', password: 'wrong-password' });
      expect(r.status).toBe(401);
    }
    const blocked = await request(app).post('/api/auth/login')
      .send({ identifier: 'nobody@sec.test', password: 'wrong-password' });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
  }, 60_000);

});

// ── Profile phone change ──────────────────────────────────────────────────────

describe('PUT /api/account/profile', () => {
  it('resets phone_verified when the number changes', async () => {
    const id = await insertCustomer({ email: 'p1@sec.test', phone: '9000000010', verified: true });
    const res = await request(app).put('/api/account/profile')
      .set('Authorization', `Bearer ${customerToken(id)}`)
      .send({ name: 'Sec Test', phone: '9000000011' });
    expect(res.status).toBe(200);
    expect(res.body.data.phone_verified).toBe(false);
  });

  it('keeps phone_verified when the number is unchanged', async () => {
    const id = await insertCustomer({ email: 'p2@sec.test', phone: '9000000012', verified: true });
    const res = await request(app).put('/api/account/profile')
      .set('Authorization', `Bearer ${customerToken(id)}`)
      .send({ name: 'Sec Test', phone: '9000000012' });
    expect(res.body.data.phone_verified).toBe(true);
  });

  it('returns 409 (not 500) when another account has verified the number', async () => {
    await insertCustomer({ email: 'p3@sec.test', phone: '9000000013', verified: true });
    const id = await insertCustomer({ email: 'p4@sec.test', phone: '9000000014' });
    const res = await request(app).put('/api/account/profile')
      .set('Authorization', `Bearer ${customerToken(id)}`)
      .send({ name: 'Sec Test', phone: '9000000013' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PHONE_TAKEN');
  });
});

// ── Resume payment ────────────────────────────────────────────────────────────

describe('POST /api/orders/:orderNumber/pay', () => {
  it('returns the Razorpay payload for the guest who placed the order', async () => {
    await insertGuestOrder({ suffix: 'PAY1' });
    const res = await request(app).post(`/api/orders/${PREFIX}PAY1/pay`).send({ email: 'victim@sec.test' });
    expect(res.status).toBe(200);
    expect(res.body.data.payment).toMatchObject({
      method: 'razorpay', razorpay_order_id: 'order_PAY1', amount: 100000, key_id: 'rzp_test_key',
    });
  });

  it('refuses someone without the order email', async () => {
    await insertGuestOrder({ suffix: 'PAY2' });
    const res = await request(app).post(`/api/orders/${PREFIX}PAY2/pay`).send({ email: 'other@sec.test' });
    expect(res.status).toBe(403);
  });

  it('refuses an order that is no longer pending', async () => {
    await insertGuestOrder({ suffix: 'PAY3', paymentStatus: 'authorized' });
    const res = await request(app).post(`/api/orders/${PREFIX}PAY3/pay`).send({ email: 'victim@sec.test' });
    expect(res.status).toBe(409);
  });

  it('GET order now includes payment_method (the confirmation page relies on it)', async () => {
    await insertGuestOrder({ suffix: 'PAY4' });
    const res = await request(app).get(`/api/orders/${PREFIX}PAY4?email=victim@sec.test`);
    expect(res.body.data.payment_method).toBe('razorpay');
  });
});

// ── Reconciler ────────────────────────────────────────────────────────────────

describe('reconcilePendingRazorpayOrders', () => {
  it('marks an order authorized when Razorpay has a payment the browser never confirmed', async () => {
    const id = await insertGuestOrder({ suffix: 'REC1', minutesAgo: 15 });
    const r = await reconcilePendingRazorpayOrders(async () => [{ id: 'pay_REC1', status: 'authorized' }]);
    expect(r.authorized).toBe(1);
    const { rows: [o] } = await db.query('SELECT payment_status, razorpay_payment_id FROM orders WHERE id = $1', [id]);
    expect(o).toEqual({ payment_status: 'authorized', razorpay_payment_id: 'pay_REC1' });
  });

  it('leaves young orders alone', async () => {
    const id = await insertGuestOrder({ suffix: 'REC2', minutesAgo: 2 });
    const lookup = jest.fn(async () => [] as Array<{ id: string; status: string }>);
    await reconcilePendingRazorpayOrders(lookup);
    expect(lookup).not.toHaveBeenCalledWith('order_REC2');
    const { rows: [o] } = await db.query('SELECT payment_status FROM orders WHERE id = $1', [id]);
    expect(o.payment_status).toBe('pending');
  });

  it('does not expire an order with a payment still in flight', async () => {
    const id = await insertGuestOrder({ suffix: 'REC3', minutesAgo: 180 });
    await reconcilePendingRazorpayOrders(async () => [{ id: 'pay_x', status: 'created' }]);
    const { rows: [o] } = await db.query('SELECT payment_status FROM orders WHERE id = $1', [id]);
    expect(o.payment_status).toBe('pending');
  });

  it('cancels an abandoned order and gives back stock, coupon use and customer stats', async () => {
    const customerId = await insertCustomer({ email: 'abandon@sec.test' });
    await db.query('UPDATE customers SET total_orders = 1, lifetime_value = 1000 WHERE id = $1', [customerId]);
    const { rows: [coupon] } = await db.query<{ id: string }>(
      `INSERT INTO coupons (code, type, value, current_use_count) VALUES ('SECTEST', 'flat', 100, 1) RETURNING id`,
    );
    const id = await insertGuestOrder({ suffix: 'REC4', minutesAgo: 180, coupon: 'SECTEST', customerId });
    await db.query(
      `INSERT INTO coupon_redemptions (coupon_id, customer_id, order_id, discount_amount) VALUES ($1, $2, $3, 100)`,
      [coupon.id, customerId, id],
    );
    await db.query('UPDATE products SET stock_qty = 2 WHERE id = $1', [productId]); // 3 - 1 taken by the order

    const r = await reconcilePendingRazorpayOrders(async () => []);
    expect(r.expired).toBe(1);

    const { rows: [o] } = await db.query('SELECT payment_status, fulfillment_status FROM orders WHERE id = $1', [id]);
    expect(o).toEqual({ payment_status: 'failed', fulfillment_status: 'cancelled' });
    const { rows: [p] } = await db.query('SELECT stock_qty FROM products WHERE id = $1', [productId]);
    expect(p.stock_qty).toBe(3);
    const { rows: [c] } = await db.query('SELECT current_use_count FROM coupons WHERE id = $1', [coupon.id]);
    expect(c.current_use_count).toBe(0);
    const { rows: [cu] } = await db.query('SELECT total_orders, lifetime_value::float AS lv FROM customers WHERE id = $1', [customerId]);
    expect(cu).toEqual({ total_orders: 0, lv: 0 });

    // A second pass must not restore the stock twice.
    await reconcilePendingRazorpayOrders(async () => []);
    const { rows: [p2] } = await db.query('SELECT stock_qty FROM products WHERE id = $1', [productId]);
    expect(p2.stock_qty).toBe(3);
  });

  it('a late browser verify after the reconciler authorized is an idempotent success', async () => {
    const crypto = await import('crypto');
    await insertGuestOrder({ suffix: 'REC5', minutesAgo: 15 });
    await reconcilePendingRazorpayOrders(async () => [{ id: 'pay_REC5', status: 'authorized' }]);
    const sig = crypto.createHmac('sha256', 'test-razorpay-secret').update('order_REC5|pay_REC5').digest('hex');
    const res = await request(app).post(`/api/orders/${PREFIX}REC5/verify-payment`).send({
      razorpay_order_id: 'order_REC5', razorpay_payment_id: 'pay_REC5', razorpay_signature: sig,
    });
    expect(res.status).toBe(200);
    expect(res.body.data.payment_status).toBe('authorized');
  });
});

describe('payment reminder (kb_complete_order)', () => {
  async function reminded(id: string) {
    const { rows: [o] } = await db.query('SELECT payment_reminder_sent_at FROM orders WHERE id = $1', [id]);
    const { rows: t } = await db.query('SELECT token FROM account_claim_tokens WHERE order_id = $1', [id]);
    return { sent: o.payment_reminder_sent_at !== null, tokens: t.length };
  }

  it('sends one reminder for an order unpaid after 45 minutes, never a second', async () => {
    const id = await insertGuestOrder({ suffix: 'REM1', phone: '9000000101', minutesAgo: 50 });
    const r = await reconcilePendingRazorpayOrders(async () => []);
    expect(r.reminded).toBe(1);
    expect(await reminded(id)).toEqual({ sent: true, tokens: 1 });
    const r2 = await reconcilePendingRazorpayOrders(async () => []);
    expect(r2.reminded).toBe(0);
    expect(await reminded(id)).toEqual({ sent: true, tokens: 1 });
  });

  it('waits until 45 minutes and stays quiet close to the auto-cancel', async () => {
    const early = await insertGuestOrder({ suffix: 'REM2', phone: '9000000102', minutesAgo: 30 });
    const late  = await insertGuestOrder({ suffix: 'REM3', phone: '9000000103', minutesAgo: 105 });
    await reconcilePendingRazorpayOrders(async () => []);
    expect((await reminded(early)).sent).toBe(false);
    expect((await reminded(late)).sent).toBe(false);
  });

  it('skips an order with a payment in flight, or when the customer has ordered again since', async () => {
    const inFlight = await insertGuestOrder({ suffix: 'REM4', phone: '9000000104', minutesAgo: 50 });
    await reconcilePendingRazorpayOrders(async (rid) => rid === 'order_REM4' ? [{ id: 'pay_y', status: 'created' }] : []);
    expect((await reminded(inFlight)).sent).toBe(false);

    const older = await insertGuestOrder({ suffix: 'REM5', phone: '9000000105', minutesAgo: 60 });
    await insertGuestOrder({ suffix: 'REM6', phone: '9000000105', minutesAgo: 20, paymentStatus: 'authorized' });
    await reconcilePendingRazorpayOrders(async () => []);
    expect((await reminded(older)).sent).toBe(false);
  });

  it('the reminder link opens the unpaid order, and a second tap still names it', async () => {
    const id = await insertGuestOrder({ suffix: 'REM7', phone: '9000000107', minutesAgo: 50 });
    await reconcilePendingRazorpayOrders(async () => []);
    const { rows: [t] } = await db.query<{ token: string }>('SELECT token FROM account_claim_tokens WHERE order_id = $1', [id]);

    const res = await request(app).post('/api/auth/claim-order').send({ token: t.token });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ order_number: PREFIX + 'REM7', awaiting_payment: true });

    const again = await request(app).post('/api/auth/claim-order').send({ token: t.token });
    expect(again.status).toBe(410);
    expect(again.body.error).toMatchObject({ code: 'TOKEN_USED', order_number: PREFIX + 'REM7', awaiting_payment: true });
  });
});

describe('reconcileAuthorizedRazorpayOrders', () => {
  async function authorizedOrder(suffix: string, opts: { coupon?: string | null; customerId?: string | null; fulfilled?: boolean } = {}) {
    const id = await insertGuestOrder({ suffix, paymentStatus: 'authorized', minutesAgo: 30, coupon: opts.coupon, customerId: opts.customerId });
    await db.query(
      `UPDATE orders SET razorpay_payment_id = $2, razorpay_authorized_at = NOW(),
              fulfillment_status = $3 WHERE id = $1`,
      [id, `pay_${suffix}`, opts.fulfilled ? 'fulfilled' : 'unfulfilled'],
    );
    return id;
  }
  const state = (status: string, captured = false, amount_refunded = 0) =>
    async () => ({ status, captured, amount: 100000, amount_refunded });

  it('cancels an order whose payment Razorpay refunded before capture, and gives everything back', async () => {
    const customerId = await insertCustomer({ email: 'autovoid@sec.test' });
    await db.query('UPDATE customers SET total_orders = 1, lifetime_value = 1000 WHERE id = $1', [customerId]);
    const { rows: [coupon] } = await db.query<{ id: string }>(
      `INSERT INTO coupons (code, type, value, current_use_count) VALUES ('SECTEST', 'flat', 100, 1) RETURNING id`,
    );
    const id = await authorizedOrder('AV1', { coupon: 'SECTEST', customerId });
    await db.query(
      `INSERT INTO coupon_redemptions (coupon_id, customer_id, order_id, discount_amount) VALUES ($1, $2, $3, 100)`,
      [coupon.id, customerId, id],
    );
    await db.query('UPDATE products SET stock_qty = 2 WHERE id = $1', [productId]); // the order took one

    const lookup = jest.fn(state('refunded', false, 100000));
    const r = await reconcileAuthorizedRazorpayOrders(lookup);
    expect(lookup).toHaveBeenCalledWith('pay_AV1');
    expect(r.voided).toBe(1);

    const { rows: [o] } = await db.query('SELECT payment_status, fulfillment_status, admin_notes FROM orders WHERE id = $1', [id]);
    expect(o.payment_status).toBe('voided');
    expect(o.fulfillment_status).toBe('cancelled');
    expect(o.admin_notes).toMatch(/not captured in time/);
    const { rows: [p] } = await db.query('SELECT stock_qty FROM products WHERE id = $1', [productId]);
    expect(p.stock_qty).toBe(3);
    const { rows: [c] } = await db.query('SELECT current_use_count FROM coupons WHERE id = $1', [coupon.id]);
    expect(c.current_use_count).toBe(0);
    const { rows: [cu] } = await db.query('SELECT total_orders, lifetime_value::float AS lv FROM customers WHERE id = $1', [customerId]);
    expect(cu).toEqual({ total_orders: 0, lv: 0 });

    // The order is no longer authorized, so the next pass leaves it (and the stock) alone.
    const again = await reconcileAuthorizedRazorpayOrders(lookup);
    expect(again.voided).toBe(0);
    const { rows: [p2] } = await db.query('SELECT stock_qty FROM products WHERE id = $1', [productId]);
    expect(p2.stock_qty).toBe(3);
  });

  it('cancels an order whose payment failed', async () => {
    const id = await authorizedOrder('AV2');
    const r = await reconcileAuthorizedRazorpayOrders(state('failed'));
    expect(r.voided).toBe(1);
    const { rows: [o] } = await db.query('SELECT payment_status, fulfillment_status FROM orders WHERE id = $1', [id]);
    expect(o).toEqual({ payment_status: 'voided', fulfillment_status: 'cancelled' });
  });

  it('records a payment captured in the Razorpay Dashboard as paid', async () => {
    const id = await authorizedOrder('AV3');
    const r = await reconcileAuthorizedRazorpayOrders(state('captured', true));
    expect(r.captured).toBe(1);
    const { rows: [o] } = await db.query('SELECT payment_status, captured_amount::float AS cap, fulfillment_status FROM orders WHERE id = $1', [id]);
    expect(o).toEqual({ payment_status: 'paid', cap: 1000, fulfillment_status: 'unfulfilled' });
  });

  it('leaves a payment that is still waiting to be captured alone', async () => {
    const id = await authorizedOrder('AV4');
    const r = await reconcileAuthorizedRazorpayOrders(state('authorized'));
    expect(r).toEqual({ voided: 0, captured: 0 });
    const { rows: [o] } = await db.query('SELECT payment_status, fulfillment_status FROM orders WHERE id = $1', [id]);
    expect(o).toEqual({ payment_status: 'authorized', fulfillment_status: 'unfulfilled' });
  });

  it('does not cancel a shipped order, only flags that its payment was never collected', async () => {
    const id = await authorizedOrder('AV5', { fulfilled: true });
    await db.query('UPDATE products SET stock_qty = 2 WHERE id = $1', [productId]);
    const r = await reconcileAuthorizedRazorpayOrders(state('refunded', false, 100000));
    expect(r.voided).toBe(1);
    const { rows: [o] } = await db.query('SELECT payment_status, fulfillment_status, admin_notes FROM orders WHERE id = $1', [id]);
    expect(o.payment_status).toBe('voided');
    expect(o.fulfillment_status).toBe('fulfilled');
    expect(o.admin_notes).toMatch(/WARNING: the order was already shipped/);
    const { rows: [p] } = await db.query('SELECT stock_qty FROM products WHERE id = $1', [productId]);
    expect(p.stock_qty).toBe(2);
  });

  it('a failed Razorpay lookup for one order does not stop the others', async () => {
    const bad = await authorizedOrder('AV6');
    const good = await authorizedOrder('AV7');
    const r = await reconcileAuthorizedRazorpayOrders(async (pid) => {
      if (pid === 'pay_AV6') throw new Error('Razorpay down');
      return { status: 'refunded', captured: false, amount: 100000, amount_refunded: 100000 };
    });
    expect(r.voided).toBe(1);
    const { rows } = await db.query('SELECT id, payment_status FROM orders WHERE id = ANY($1::uuid[])', [[bad, good]]);
    const by = Object.fromEntries(rows.map((x: { id: string; payment_status: string }) => [x.id, x.payment_status]));
    expect(by[bad]).toBe('authorized');
    expect(by[good]).toBe('voided');
  });
});

// ── Orders for unpublished products ───────────────────────────────────────────

describe('GET /api/products?ids=', () => {
  it('ignores malformed ids instead of failing with 500', async () => {
    const res = await request(app).get(`/api/products?ids=not-a-uuid,${productId}`);
    expect(res.status).toBe(200);
    expect(res.body.data.map((p: { id: string }) => p.id)).toEqual([productId]);
  });

  it('hides products that are not active', async () => {
    await db.query(`UPDATE products SET status = 'draft' WHERE id = $1`, [productId]);
    const res = await request(app).get(`/api/products?ids=${productId}`);
    expect(res.body.data).toHaveLength(0);
  });
});
