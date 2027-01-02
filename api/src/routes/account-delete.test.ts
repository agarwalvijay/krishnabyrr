// A customer deletes their own account (App Store rule 5.1.1(v)). Orders,
// exchanges and coupon use are kept for tax records but lose the link to the
// account; everything personal that hangs off the customer goes.

import request from 'supertest';
import jwt from 'jsonwebtoken';
import { Pool } from 'pg';

import app from '../app';
import { createTestPool } from '../db/client';
import { closeRedis } from '../redis';
import { pushToCustomer } from '../services/push';

const JWT_SECRET = process.env.JWT_SECRET as string;
const PREFIX = 'KB-DEL-';
const PHONE = '9100000077';
const EMAIL = 'leaving@del.test';

let db: Pool;

function tokenFor(id: string): string {
  return jwt.sign({ id, email: EMAIL, name: 'Delete Test', phone: PHONE, sub: 'customer' }, JWT_SECRET, { expiresIn: '1h' });
}

async function seedCustomer() {
  const { rows: [c] } = await db.query<{ id: string }>(
    `INSERT INTO customers (email, name, phone, phone_verified) VALUES ($1, 'Delete Test', $2, true) RETURNING id`,
    [EMAIL, PHONE],
  );
  const { rows: [o] } = await db.query<{ id: string }>(
    `INSERT INTO orders (
       order_number, customer_id, line_items, subtotal, discount_amount, shipping_amount, gst_amount,
       total, payment_status, payment_method, fulfillment_status, shipping_address, policy_snapshot
     ) VALUES ($1, $2, '[]', 500, 0, 0, 0, 500, 'paid', 'razorpay', 'unfulfilled', $3, '{}')
     RETURNING id`,
    [PREFIX + '1', c.id, JSON.stringify({ name: 'Delete Test', phone: PHONE })],
  );
  await db.query(
    `INSERT INTO exchange_requests (exchange_number, order_id, customer_id, items, reason)
     VALUES ($1, $2, $3, '[]', 'other')`, [PREFIX + '1-EX-001', o.id, c.id],
  );
  await db.query(
    `INSERT INTO coupon_redemptions (customer_id, order_id, discount_amount) VALUES ($1, $2, 50)`, [c.id, o.id],
  );
  await db.query(
    `INSERT INTO addresses (customer_id, name, phone, line1, city, state, pincode)
     VALUES ($1, 'Delete Test', $2, '1 Road', 'Pune', 'Maharashtra', '411001')`, [c.id, PHONE],
  );
  await db.query(`INSERT INTO device_tokens (customer_id, fcm_token, platform) VALUES ($1, 'tok-del', 'ios')`, [c.id]);
  await db.query(
    `INSERT INTO account_claim_tokens (token, order_id, phone) VALUES ('claim-del-test', $1, $2)`, [o.id, PHONE],
  );
  await db.query(`INSERT INTO newsletter_subscribers (email) VALUES ($1) ON CONFLICT DO NOTHING`, [EMAIL]);
  return { customerId: c.id, orderId: o.id };
}

async function cleanup() {
  await db.query(`DELETE FROM coupon_redemptions WHERE order_id IN (SELECT id FROM orders WHERE order_number LIKE '${PREFIX}%')`);
  await db.query(`DELETE FROM exchange_requests WHERE exchange_number LIKE '${PREFIX}%'`);
  await db.query(`DELETE FROM orders WHERE order_number LIKE '${PREFIX}%'`);
  await db.query(`DELETE FROM customers WHERE email = $1`, [EMAIL]);
  await db.query(`DELETE FROM newsletter_subscribers WHERE email = $1`, [EMAIL]);
}

beforeAll(async () => { db = createTestPool(); await cleanup(); });
afterEach(cleanup);
afterAll(async () => { await cleanup(); await db.end(); await closeRedis(); });

describe('DELETE /api/account', () => {
  it('needs the confirmation in the body', async () => {
    const { customerId } = await seedCustomer();
    const res = await request(app).delete('/api/account').set('Authorization', `Bearer ${tokenFor(customerId)}`);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('CONFIRM_REQUIRED');
    const { rowCount } = await db.query(`SELECT 1 FROM customers WHERE id = $1`, [customerId]);
    expect(rowCount).toBe(1);
  });

  it('needs a signed-in customer', async () => {
    const res = await request(app).delete('/api/account').send({ confirm: 'DELETE' });
    expect(res.status).toBe(401);
  });

  it('deletes the account, keeps the order records unlinked, and ends the session', async () => {
    const { customerId, orderId } = await seedCustomer();
    const auth = `Bearer ${tokenFor(customerId)}`;

    const res = await request(app).delete('/api/account').set('Authorization', auth).send({ confirm: 'DELETE' });
    expect(res.status).toBe(200);
    expect(res.body.data.deleted).toBe(true);

    const count = async (sql: string, p: unknown[]) => (await db.query(sql, p)).rowCount;
    expect(await count(`SELECT 1 FROM customers WHERE id = $1`, [customerId])).toBe(0);
    expect(await count(`SELECT 1 FROM addresses WHERE customer_id = $1`, [customerId])).toBe(0);
    expect(await count(`SELECT 1 FROM device_tokens WHERE customer_id = $1`, [customerId])).toBe(0);
    expect(await count(`SELECT 1 FROM account_claim_tokens WHERE phone = $1`, [PHONE])).toBe(0);
    expect(await count(`SELECT 1 FROM newsletter_subscribers WHERE email = $1`, [EMAIL])).toBe(0);

    const { rows: [order] } = await db.query(`SELECT customer_id FROM orders WHERE id = $1`, [orderId]);
    expect(order.customer_id).toBeNull();
    const { rows: [ex] } = await db.query(`SELECT customer_id FROM exchange_requests WHERE order_id = $1`, [orderId]);
    expect(ex.customer_id).toBeNull();
    const { rows: [cr] } = await db.query(`SELECT customer_id FROM coupon_redemptions WHERE order_id = $1`, [orderId]);
    expect(cr.customer_id).toBeNull();

    const me = await request(app).get('/api/auth/me').set('Authorization', auth);
    expect(me.status).toBe(401);
  });
});

describe('pushToCustomer', () => {
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; });

  it('sends iPhone (Expo) tokens through Expo and drops the ones Expo no longer knows', async () => {
    const { customerId } = await seedCustomer();
    await db.query(
      `INSERT INTO device_tokens (customer_id, fcm_token, platform) VALUES
         ($1, 'ExponentPushToken[live]', 'ios'), ($1, 'ExponentPushToken[gone]', 'ios')`, [customerId],
    );
    const sent: unknown[] = [];
    global.fetch = jest.fn(async (_url: unknown, init?: { body?: unknown }) => {
      const msgs = JSON.parse(String(init?.body)) as Array<{ to: string }>;
      sent.push(...msgs);
      return new Response(JSON.stringify({ data: msgs.map(m => m.to.includes('gone')
        ? { status: 'error', message: 'not registered', details: { error: 'DeviceNotRegistered' } }
        : { status: 'ok', id: 'x' }) }), { status: 200 });
    }) as unknown as typeof fetch;

    await pushToCustomer(customerId, { title: 'Shipped', body: 'On its way', data: { url: '/account/orders' } });

    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({ title: 'Shipped', body: 'On its way', data: { url: '/account/orders' } });
    // The stale-token cleanup runs in the background
    await new Promise(r => setTimeout(r, 200));
    const { rows } = await db.query<{ fcm_token: string }>(
      `SELECT fcm_token FROM device_tokens WHERE customer_id = $1 AND fcm_token LIKE 'Exponent%'`, [customerId],
    );
    expect(rows.map(r => r.fcm_token)).toEqual(['ExponentPushToken[live]']);
  });
});
