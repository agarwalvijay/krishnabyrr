/**
 * The exchange flow once a replacement is due:
 *   approved → received → shipped (stock taken, courier and tracking, message)
 *   or → refunded (no replacement).
 */

import { Pool } from 'pg';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import { dropAndRecreateSchema, runMigrations } from '../db/migrate';
import { runSeed } from '../db/seed';
import { closeRedis } from '../redis';
import { sendExchangeShipped, sendRefundInitiated } from '../services/whatsapp';

jest.mock('../services/whatsapp', () => ({
  ...jest.requireActual('../services/whatsapp'),
  sendExchangeShipped: jest.fn(),
  sendRefundInitiated: jest.fn(),
  sendExchangeApproved: jest.fn(),
}));

const testPool = new Pool({
  host: process.env.DB_HOST ?? 'localhost',
  port: parseInt(process.env.DB_PORT ?? '5432', 10),
  user: process.env.DB_USER ?? 'vijayagarwal',
  password: process.env.DB_PASSWORD ?? undefined,
  database: 'krishnabyrr_test',
});

const JWT_SECRET = process.env.JWT_SECRET ?? 'test-secret-do-not-use-in-prod';

let admin: string;
let customerJwt: string;
let customerId: string;
let orderId: string;
let productId: string;

async function newExchange(n: number): Promise<string> {
  const { rows: [er] } = await testPool.query<{ id: string }>(
    `INSERT INTO exchange_requests (exchange_number, order_id, customer_id, items, reason, status)
     VALUES ($1, $2, $3, $4, 'defect', 'requested') RETURNING id`,
    [`KB-EXS-001-EX-00${n}`, orderId, customerId, JSON.stringify([{ product_id: productId, quantity: 1 }])],
  );
  return er.id;
}

const patch = (id: string, body: object) =>
  request(app).patch(`/api/admin/orders/exchanges/${id}`).set('Authorization', `Bearer ${admin}`).send(body);
const ship = (id: string, body: object) =>
  request(app).post(`/api/admin/orders/exchanges/${id}/ship`).set('Authorization', `Bearer ${admin}`).send(body);
/** Messages go out just after the reply; wait for them. */
async function calledSoon(fn: unknown) {
  for (let i = 0; i < 40 && (fn as jest.Mock).mock.calls.length === 0; i++) await new Promise((r) => setTimeout(r, 25));
}
const stock = async () =>
  (await testPool.query<{ stock_qty: number }>('SELECT stock_qty FROM products WHERE id = $1', [productId])).rows[0].stock_qty;

beforeAll(async () => {
  await dropAndRecreateSchema(testPool);
  await runMigrations(testPool);
  await runSeed(testPool);

  const { rows: [a] } = await testPool.query(`SELECT id FROM admin_users WHERE email = 'super@krishnabyrr.com'`);
  admin = jwt.sign({ id: a.id, email: 'super@krishnabyrr.com', role: 'super_admin' }, JWT_SECRET, { expiresIn: '1h' });

  const { rows: [c] } = await testPool.query(
    `INSERT INTO customers (email, name, phone, phone_verified) VALUES ('exs@example.com', 'Ex Ship', '9000000901', true) RETURNING id`);
  customerId = c.id;
  customerJwt = jwt.sign({ id: c.id, email: 'exs@example.com', name: 'Ex Ship', phone: '9000000901', sub: 'customer' }, JWT_SECRET, { expiresIn: '1h' });

  const { rows: [p] } = await testPool.query<{ id: string; name: string; sku: string }>(
    `UPDATE products SET stock_qty = 2 WHERE id = (SELECT id FROM products ORDER BY created_at LIMIT 1) RETURNING id, name, sku`);
  productId = p.id;

  const { rows: [o] } = await testPool.query(
    `INSERT INTO orders (customer_id, order_number, line_items, subtotal, discount_amount, shipping_amount, gst_amount,
                         total, payment_status, payment_method, fulfillment_status, fulfilled_at, shipping_address, policy_snapshot)
     VALUES ($1, 'KB-EXS-001', $2, 5000, 0, 0, 0, 5000, 'paid', 'manual', 'fulfilled', NOW(), $3, '{}') RETURNING id`,
    [customerId,
     JSON.stringify([{ product_id: productId, name: p.name, sku: p.sku, quantity: 1, unit_price: 5000, line_total: 5000 }]),
     JSON.stringify({ name: 'Ex Ship', phone: '9000000901', line1: '1 Road', city: 'Delhi', state: 'Delhi', pincode: '110001' })],
  );
  orderId = o.id;
});

afterAll(async () => {
  await testPool.end();
  await closeRedis();
});

describe('exchange replacement shipping', () => {
  let id: string;

  it('needs the item back before the replacement can ship', async () => {
    id = await newExchange(1);
    expect((await patch(id, { status: 'approved' })).status).toBe(200);
    const early = await ship(id, { items: [{ product_id: productId, quantity: 1 }] });
    expect(early.status).toBe(409);
    expect(early.body.error.message).toMatch(/received first/);

    const recv = await patch(id, { status: 'received' });
    expect(recv.status).toBe(200);
    expect(recv.body.data.received_at).not.toBeNull();
  });

  it('shows the stock to send from and prints the label', async () => {
    const det = await request(app).get(`/api/admin/orders/exchanges/${id}`).set('Authorization', `Bearer ${admin}`);
    expect(det.body.data.stock).toEqual([expect.objectContaining({ product_id: productId, stock_qty: 2 })]);
    const label = await request(app).get(`/api/admin/orders/exchanges/${id}/label?items=${productId}:1`).set('Authorization', `Bearer ${admin}`);
    expect(label.status).toBe(200);
    expect(label.headers['content-type']).toMatch(/pdf/);
  });

  it('refuses to send more than is in stock, and takes nothing', async () => {
    const res = await ship(id, { items: [{ product_id: productId, quantity: 3 }] });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('OUT_OF_STOCK');
    expect(await stock()).toBe(2);
  });

  it('ships: takes it out of stock, saves the tracking and tells the customer', async () => {
    const res = await ship(id, {
      items: [{ product_id: productId, quantity: 1 }],
      courier_name: 'DTDC', tracking_number: 'D123', tracking_url: 'https://www.dtdc.com/track-your-shipment/?awb=D123',
    });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'shipped', courier_name: 'DTDC', tracking_number: 'D123' });
    expect(await stock()).toBe(1);
    const { rows: log } = await testPool.query(
      `SELECT qty_change, order_id FROM inventory_log WHERE change_type = 'exchange_shipped' AND product_id = $1`, [productId]);
    expect(log).toEqual([{ qty_change: -1, order_id: orderId }]);
    await calledSoon(sendExchangeShipped);
    expect(sendExchangeShipped).toHaveBeenCalledWith(expect.objectContaining({
      phone: '9000000901', orderNumber: 'KB-EXS-001', exchangeNumber: 'KB-EXS-001-EX-001', courier: 'DTDC', tracking: 'D123',
    }));
  });

  it('a tracking fix saves without a second message, and a shipped exchange cannot step back', async () => {
    (sendExchangeShipped as jest.Mock).mockClear();
    const fix = await patch(id, { tracking_number: 'D124' });
    expect(fix.body.data.tracking_number).toBe('D124');
    await new Promise((r) => setTimeout(r, 200));
    expect(sendExchangeShipped).not.toHaveBeenCalled();
    expect((await patch(id, { status: 'received' })).status).toBe(409);
    expect((await ship(id, { items: [{ product_id: productId, quantity: 1 }] })).status).toBe(409);
  });

  it('the customer sees the replacement and its tracking', async () => {
    const res = await request(app).get('/api/exchanges').set('Authorization', `Bearer ${customerJwt}`);
    const mine = res.body.data.find((e: { id: string }) => e.id === id);
    expect(mine).toMatchObject({ status: 'shipped', courier_name: 'DTDC', tracking_number: 'D124' });
    expect(mine.replacement_items[0]).toMatchObject({ product_id: productId, quantity: 1 });
  });
});

describe('exchange refunded instead', () => {
  it('needs the order refunded first, unless it was paid and refunded outside the site', async () => {
    const id = await newExchange(2);
    await patch(id, { status: 'approved' });
    await patch(id, { status: 'received' });

    const blocked = await patch(id, { status: 'refunded', refund_amount: 5000 });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('NOT_REFUNDED');

    const ok = await patch(id, { status: 'refunded', refund_amount: 5000, refunded_elsewhere: true });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ status: 'refunded', refund_amount: '5000.00' });
    await calledSoon(sendRefundInitiated);
    expect(sendRefundInitiated).toHaveBeenCalledWith(expect.objectContaining({ orderNumber: 'KB-EXS-001', amount: 5000 }));
  });

  it('refuses a step out of order', async () => {
    const id = await newExchange(3);
    const res = await patch(id, { status: 'received' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_STEP');
  });
});

describe('earnings and customer spend count refunds', () => {
  it('the dashboard takes refunds off, and the customer shows what they actually spent', async () => {
    const dash = () => request(app).get('/api/admin/dashboard').set('Authorization', `Bearer ${admin}`);
    const before = (await dash()).body.data.revenue;
    await testPool.query(`UPDATE orders SET captured_amount = 5000, refunded_amount = 700 WHERE id = $1`, [orderId]);
    await testPool.query(`INSERT INTO order_refunds (order_id, amount, razorpay_refund_id) VALUES ($1, 700, 'rfnd_test')`, [orderId]);
    // A stored running total that has drifted is not what is shown.
    await testPool.query(`UPDATE customers SET total_orders = 9, lifetime_value = 99999 WHERE id = $1`, [customerId]);

    const after = (await dash()).body.data.revenue;
    expect(Number(after.all_refunds) - Number(before.all_refunds)).toBe(700);
    expect(Number(before.all_time) - Number(after.all_time)).toBe(700);
    expect(Number(after.all_time)).toBe(Number(after.all_sales) - Number(after.all_refunds));

    const cust = await request(app).get(`/api/admin/customers/${customerId}`).set('Authorization', `Bearer ${admin}`);
    expect(cust.body.data).toMatchObject({ total_orders: 1, lifetime_value: '4300.00' });
    const list = await request(app).get('/api/admin/customers?q=exs@example.com').set('Authorization', `Bearer ${admin}`);
    expect(list.body.data[0]).toMatchObject({ total_orders: 1, lifetime_value: '4300.00' });
  });
});
