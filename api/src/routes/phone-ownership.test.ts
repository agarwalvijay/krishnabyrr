// Phone ownership: a number belongs to an account only once that account has
// verified it. Covers phone squatting (registering with a stranger's number),
// account-bound WhatsApp links, the confirm/decline step, and password login
// when several unverified accounts list one number.

import request from 'supertest';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import { Pool } from 'pg';

import app from '../app';
import { createTestPool } from '../db/client';
import { closeRedis, getRedisClient } from '../redis';
import { createLoginToken, createVerificationToken } from '../services/otp';
import { createClaimToken } from '../services/claim-token';

const JWT_SECRET = process.env.JWT_SECRET as string;
const PREFIX = 'KB-PHO-';
const VICTIM = '9100000001';

let db: Pool;

function tokenFor(id: string): string {
  return jwt.sign({ id, email: null, name: 'T', phone: null, sub: 'customer' }, JWT_SECRET, { expiresIn: '1h' });
}

async function insertCustomer(f: { email?: string | null; phone?: string | null; verified?: boolean; password?: string }) {
  const hash = f.password ? await bcrypt.hash(f.password, 4) : null;
  const { rows: [c] } = await db.query<{ id: string }>(
    `INSERT INTO customers (email, name, phone, phone_verified, password_hash)
     VALUES ($1, 'Phone Test', $2, $3, $4) RETURNING id`,
    [f.email ?? null, f.phone ?? null, f.verified ?? false, hash],
  );
  return c.id;
}

async function insertGuestOrder(suffix: string, phone = VICTIM) {
  const { rows: [o] } = await db.query<{ id: string }>(
    `INSERT INTO orders (
       order_number, guest_email, guest_phone, line_items, subtotal, discount_amount,
       shipping_amount, gst_amount, total, payment_status, payment_method, fulfillment_status,
       shipping_address, policy_snapshot
     ) VALUES ($1, 'guest@pho.test', $2, '[]', 500, 0, 0, 0, 500, 'authorized', 'razorpay',
               'unfulfilled', $3, '{}')
     RETURNING id`,
    [PREFIX + suffix, phone, JSON.stringify({ name: 'Real Owner', phone })],
  );
  return o.id;
}

async function cleanup() {
  await db.query(`DELETE FROM orders WHERE order_number LIKE '${PREFIX}%'`);
  await db.query(`DELETE FROM phone_otps WHERE phone LIKE '91000000%'`);
  await db.query(`DELETE FROM customers WHERE name IN ('Phone Test', 'Real Owner') OR email LIKE '%@pho.test'`);
  const redis = await getRedisClient();
  const keys = await redis.keys('rl:*');
  if (keys.length) await redis.del(keys);
}

beforeAll(async () => { db = createTestPool(); await cleanup(); });
afterEach(cleanup);
afterAll(async () => { await cleanup(); await db.end(); await closeRedis(); });

describe('registering with a number', () => {
  it('is not blocked by an unverified account listing it', async () => {
    await insertCustomer({ email: 'squatter@pho.test', phone: VICTIM });
    const res = await request(app).post('/api/auth/register')
      .send({ name: 'Phone Test', email: 'owner@pho.test', phone: VICTIM });
    expect(res.status).toBe(201);
  });

  it('is blocked by the verified owner', async () => {
    await insertCustomer({ email: 'owner@pho.test', phone: VICTIM, verified: true });
    const res = await request(app).post('/api/auth/register')
      .send({ name: 'Phone Test', email: 'other@pho.test', phone: VICTIM });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PHONE_TAKEN');
  });
});

describe('send-login-link', () => {
  it('sends nothing for a number no account has verified', async () => {
    await insertCustomer({ email: 'squatter@pho.test', phone: VICTIM });
    const res = await request(app).post('/api/auth/send-login-link').send({ identifier: VICTIM });
    expect(res.status).toBe(200);
    const { rowCount } = await db.query(`SELECT 1 FROM phone_otps WHERE phone = $1`, [VICTIM]);
    expect(rowCount).toBe(0);
  });

  it('sends nothing via an email whose account has not verified its number', async () => {
    await insertCustomer({ email: 'squatter@pho.test', phone: VICTIM });
    await request(app).post('/api/auth/send-login-link').send({ identifier: 'squatter@pho.test' });
    const { rowCount } = await db.query(`SELECT 1 FROM phone_otps WHERE phone = $1`, [VICTIM]);
    expect(rowCount).toBe(0);
  });

  it('issues a link bound to the verified owner', async () => {
    const owner = await insertCustomer({ email: 'owner@pho.test', phone: VICTIM, verified: true });
    await request(app).post('/api/auth/send-login-link').send({ identifier: VICTIM });
    const { rows } = await db.query(`SELECT customer_id FROM phone_otps WHERE phone = $1`, [VICTIM]);
    expect(rows).toEqual([{ customer_id: owner }]);
  });
});

describe('verify-login-link', () => {
  it('signs in to the account the link was issued for', async () => {
    const owner = await insertCustomer({ email: 'owner@pho.test', phone: VICTIM, verified: true });
    const t = await createLoginToken(VICTIM, owner);
    const res = await request(app).post('/api/auth/verify-login-link').send({ token: t });
    expect(res.status).toBe(200);
    expect(res.body.data.customer.id).toBe(owner);
  });

  it('refuses once the account no longer holds that verified number', async () => {
    const owner = await insertCustomer({ email: 'owner@pho.test', phone: VICTIM, verified: true });
    const t = await createLoginToken(VICTIM, owner);
    await db.query(`UPDATE customers SET phone = '9100000099', phone_verified = false WHERE id = $1`, [owner]);
    const res = await request(app).post('/api/auth/verify-login-link').send({ token: t });
    expect(res.status).toBe(404);
  });
});

describe('verify-phone', () => {
  it('verifies only the account the link was sent for', async () => {
    const squatter = await insertCustomer({ email: 'squatter@pho.test', phone: VICTIM });
    const owner    = await insertCustomer({ email: 'owner@pho.test', phone: VICTIM });
    const t = await createVerificationToken(VICTIM, owner);

    const res = await request(app).post('/api/auth/verify-phone').send({ token: t });
    expect(res.status).toBe(200);
    expect(res.body.data.customer.id).toBe(owner);

    const { rows } = await db.query<{ id: string; phone_verified: boolean }>(
      `SELECT id, phone_verified FROM customers WHERE id IN ($1, $2)`, [squatter, owner]);
    const byId = Object.fromEntries(rows.map(r => [r.id, r.phone_verified]));
    expect(byId).toEqual({ [owner]: true, [squatter]: false });
  });

  it('links guest orders to the verifying account, not to a squatter', async () => {
    const squatter = await insertCustomer({ email: 'squatter@pho.test', phone: VICTIM });
    const owner    = await insertCustomer({ email: 'owner@pho.test', phone: VICTIM });
    const orderId  = await insertGuestOrder('V1');
    await request(app).post('/api/auth/verify-phone')
      .send({ token: await createVerificationToken(VICTIM, owner) });
    const { rows: [o] } = await db.query(`SELECT customer_id FROM orders WHERE id = $1`, [orderId]);
    expect(o.customer_id).toBe(owner);
    expect(o.customer_id).not.toBe(squatter);
  });

  it('returns 409 when another account has already verified the number', async () => {
    await insertCustomer({ email: 'owner@pho.test', phone: VICTIM, verified: true });
    const squatter = await insertCustomer({ email: 'squatter@pho.test', phone: VICTIM });
    const res = await request(app).post('/api/auth/verify-phone')
      .send({ token: await createVerificationToken(VICTIM, squatter) });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PHONE_TAKEN');
  });

  it('refuses a link whose number has since been changed on the account', async () => {
    const id = await insertCustomer({ email: 'owner@pho.test', phone: VICTIM });
    const t = await createVerificationToken(VICTIM, id);
    await db.query(`UPDATE customers SET phone = '9100000098' WHERE id = $1`, [id]);
    const res = await request(app).post('/api/auth/verify-phone').send({ token: t });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('PHONE_CHANGED');
  });

  it('send-verification refuses a number another account has verified', async () => {
    await insertCustomer({ email: 'owner@pho.test', phone: VICTIM, verified: true });
    const squatter = await insertCustomer({ email: 'squatter@pho.test', phone: VICTIM });
    const res = await request(app).post('/api/auth/send-verification')
      .set('Authorization', `Bearer ${tokenFor(squatter)}`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PHONE_TAKEN');
  });
});

describe('magic-link preview and decline', () => {
  it('preview names the account and masks its email without using the link up', async () => {
    const id = await insertCustomer({ email: 'owner@pho.test', phone: VICTIM });
    const t = await createVerificationToken(VICTIM, id);
    const preview = await request(app).post('/api/auth/magic-link/preview').send({ token: t, purpose: 'verify' });
    expect(preview.status).toBe(200);
    expect(preview.body.data).toEqual({ purpose: 'verify', name: 'Phone Test', email: 'o•••@pho.test' });

    const verify = await request(app).post('/api/auth/verify-phone').send({ token: t });
    expect(verify.status).toBe(200);
  });

  it('preview does not accept a login link as a verify link', async () => {
    const id = await insertCustomer({ email: 'owner@pho.test', phone: VICTIM, verified: true });
    const t = await createLoginToken(VICTIM, id);
    const res = await request(app).post('/api/auth/magic-link/preview').send({ token: t, purpose: 'verify' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INVALID');
  });

  it('decline uses the link up, so it can no longer be approved', async () => {
    const id = await insertCustomer({ email: 'owner@pho.test', phone: VICTIM });
    const t = await createVerificationToken(VICTIM, id);
    const decline = await request(app).post('/api/auth/magic-link/decline').send({ token: t, purpose: 'verify' });
    expect(decline.status).toBe(200);

    const verify = await request(app).post('/api/auth/verify-phone').send({ token: t });
    expect(verify.status).toBe(422);
    expect(verify.body.error.code).toBe('ALREADY_USED');
    const { rows: [c] } = await db.query(`SELECT phone_verified FROM customers WHERE id = $1`, [id]);
    expect(c.phone_verified).toBe(false);
  });

  it('refuses links issued before tokens named an account', async () => {
    await db.query(
      `INSERT INTO phone_otps (phone, otp_hash, expires_at, purpose)
       VALUES ($1, encode(sha256('legacy-token'::bytea), 'hex'), NOW() + INTERVAL '10 minutes', 'verify')`,
      [VICTIM],
    );
    const res = await request(app).post('/api/auth/magic-link/preview').send({ token: 'legacy-token', purpose: 'verify' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INVALID');
  });
});

describe('claim-order', () => {
  it('creates a new verified account instead of entering a squatter\'s', async () => {
    const squatter = await insertCustomer({ email: 'squatter@pho.test', phone: VICTIM, password: 'squatter-pass' });
    const orderId  = await insertGuestOrder('C1');
    const t = await createClaimToken(orderId, VICTIM);

    const res = await request(app).post('/api/auth/claim-order').send({ token: t });
    expect(res.status).toBe(200);
    expect(res.body.data.customer.id).not.toBe(squatter);

    const { rows: [o] } = await db.query(`SELECT customer_id FROM orders WHERE id = $1`, [orderId]);
    expect(o.customer_id).toBe(res.body.data.customer.id);
    const { rows: [c] } = await db.query(`SELECT phone_verified FROM customers WHERE id = $1`, [o.customer_id]);
    expect(c.phone_verified).toBe(true);
  });

  it('uses the verified owner\'s account when there is one', async () => {
    const owner   = await insertCustomer({ email: 'owner@pho.test', phone: VICTIM, verified: true });
    const orderId = await insertGuestOrder('C2');
    const res = await request(app).post('/api/auth/claim-order')
      .send({ token: await createClaimToken(orderId, VICTIM) });
    expect(res.body.data.customer.id).toBe(owner);
  });
});

describe('password login by phone', () => {
  it('picks the account whose password matches when several list the number', async () => {
    await insertCustomer({ email: 'a@pho.test', phone: VICTIM, password: 'first-password' });
    const second = await insertCustomer({ email: 'b@pho.test', phone: VICTIM, password: 'second-password' });
    const res = await request(app).post('/api/auth/login')
      .send({ identifier: VICTIM, password: 'second-password' });
    expect(res.status).toBe(200);
    expect(res.body.data.customer.id).toBe(second);
  });

  it('still rejects a wrong password', async () => {
    await insertCustomer({ email: 'a@pho.test', phone: VICTIM, password: 'first-password' });
    const res = await request(app).post('/api/auth/login')
      .send({ identifier: VICTIM, password: 'wrong-password' });
    expect(res.status).toBe(401);
  });
});
