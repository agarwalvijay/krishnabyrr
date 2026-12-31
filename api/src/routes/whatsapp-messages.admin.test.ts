// WhatsApp messages in the admin: what a customer was sent, with its wording,
// and never the sign-in or claim links the messages carry.

import { Pool } from 'pg';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import { dropAndRecreateSchema, runMigrations } from '../db/migrate';
import { runSeed } from '../db/seed';
import { closeRedis } from '../redis';
import { sendLoginLink, sendOrderConfirmed, sendOrderShipped, sendOwnerNewOrder } from '../services/whatsapp';

const testPool = new Pool({
  host: process.env.DB_HOST ?? 'localhost',
  port: parseInt(process.env.DB_PORT ?? '5432', 10),
  user: process.env.DB_USER ?? 'vijayagarwal',
  password: process.env.DB_PASSWORD ?? undefined,
  database: 'krishnabyrr_test',
});
const JWT_SECRET = process.env.JWT_SECRET ?? 'test-secret-do-not-use-in-prod';

let token: string;
let customerId: string;
const env = { ...process.env };
let fetchSpy: jest.SpyInstance;

/** Sends are fire-and-forget: wait until this many have been recorded and answered. */
async function settled(n: number) {
  for (let i = 0; i < 100; i++) {
    const { rows: [{ c }] } = await testPool.query<{ c: number }>(
      "SELECT COUNT(*)::int AS c FROM whatsapp_notifications WHERE status <> 'queued'");
    if (c >= n) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('sends did not finish');
}

const list = (query: Record<string, string> = {}) =>
  request(app).get('/api/admin/whatsapp-messages').query(query).set('Authorization', `Bearer ${token}`);

beforeAll(async () => {
  await dropAndRecreateSchema(testPool);
  await runMigrations(testPool);
  await runSeed(testPool);
  const { rows: [admin] } = await testPool.query(`SELECT id FROM admin_users WHERE email = 'super@krishnabyrr.com'`);
  token = jwt.sign({ id: admin.id, email: 'super@krishnabyrr.com', role: 'super_admin' }, JWT_SECRET, { expiresIn: '1h' });

  const { rows: [c] } = await testPool.query(
    "INSERT INTO customers (email, name, phone, password_hash) VALUES ('asha-wa@example.com', 'Asha Rao', '+91 98765 43210', 'x') RETURNING id");
  customerId = c.id;
  await testPool.query(
    `INSERT INTO orders (customer_id, order_number, line_items, subtotal, discount_amount, shipping_amount, gst_amount, total,
                         payment_status, fulfillment_status, shipping_address, policy_snapshot)
     VALUES ($1, 'KB-WA-001', '[]', 3250, 0, 0, 155, 3250, 'paid', 'unfulfilled', '{"name":"Asha Rao","phone":"9123456789"}', '{}')`,
    [customerId]);

  process.env.WHATSAPP_PHONE_NUMBER_ID = 'test-number';
  process.env.WHATSAPP_ACCESS_TOKEN = 'test-token';
  process.env.OWNER_PHONE = '9000000001';
  let n = 0;
  fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async () =>
    new Response(JSON.stringify({ messages: [{ id: `wamid.${++n}` }] }), { status: 200, headers: { 'content-type': 'application/json' } }));

  sendLoginLink('9876543210', 'Asha', 'SECRET-SIGN-IN-TOKEN');
  sendOrderConfirmed({ phone: '9876543210', name: 'Asha', orderNumber: 'KB-WA-001', total: 3250, claimToken: 'SECRET-CLAIM-TOKEN' } as Parameters<typeof sendOrderConfirmed>[0]);
  // Shipped to the address's phone, not the account's: still the customer's order.
  sendOrderShipped({ phone: '9123456789', name: 'Asha', orderNumber: 'KB-WA-001', courier: 'DTDC', tracking: 'D123' } as Parameters<typeof sendOrderShipped>[0]);
  sendOwnerNewOrder({ orderNumber: 'KB-WA-001', total: 3250, itemCount: 1, itemSummary: 'Ivory Bel Buti', customerName: 'Asha Rao',
    customerContact: '9876543210', pincode: '411001', paymentLabel: 'Paid (Razorpay)' } as Parameters<typeof sendOwnerNewOrder>[0]);
  await settled(4);
}, 60_000);

afterAll(async () => {
  fetchSpy.mockRestore();
  process.env = env;
  await testPool.end();
  await closeRedis();
});

describe('GET /api/admin/whatsapp-messages', () => {
  it('saves the wording but never a link', async () => {
    const { rows } = await testPool.query('SELECT row_to_json(w)::text AS j FROM whatsapp_notifications w');
    const all = rows.map((r) => r.j).join('\n');
    expect(all).not.toContain('SECRET-SIGN-IN-TOKEN');
    expect(all).not.toContain('SECRET-CLAIM-TOKEN');
    const res = await list({ template: 'kb_login_link' });
    expect(res.body.data[0]).toMatchObject({
      label: 'Sign-in link', to: 'customer', link_button: 'Sign In', customer_id: customerId, customer_name: 'Asha Rao',
      text: expect.stringMatching(/^Hi Asha! Tap the button below to sign in/),
    });
  });

  it("lists a customer's messages, including those to the order's phone, without the shop's own alerts", async () => {
    const res = await list({ customer_id: customerId });
    expect(res.status).toBe(200);
    expect(res.body.data.map((m: { template_name: string }) => m.template_name).sort())
      .toEqual(['kb_login_link', 'kb_order_conf', 'kb_order_shipped']);
    const shipped = res.body.data.find((m: { template_name: string }) => m.template_name === 'kb_order_shipped');
    expect(shipped).toMatchObject({ order_number: 'KB-WA-001', status: 'sent', text: 'Hi Asha! Your order KB-WA-001 has been shipped via DTDC. Tracking: D123' });
  });

  it("lists an order's messages, the shop's alert included", async () => {
    const res = await list({ order_number: 'KB-WA-001' });
    expect(res.body.data.map((m: { template_name: string }) => m.template_name).sort())
      .toEqual(['kb_order_conf', 'kb_order_shipped', 'kb_owner_new_order']);
    expect(res.body.data.find((m: { to: string }) => m.to === 'owner').label).toBe('New order alert');
    expect(res.body.data[0].order_id).toEqual(expect.any(String));
  });

  it('filters by status and searches by name, phone and order number', async () => {
    await testPool.query("UPDATE whatsapp_notifications SET status = 'failed', error_msg = '131026: not on WhatsApp' WHERE template_name = 'kb_order_shipped'");
    const failed = await list({ status: 'failed' });
    expect(failed.body.meta.total).toBe(1);
    expect(failed.body.data[0].error_msg).toBe('131026: not on WhatsApp');
    expect((await list({ q: 'asha' })).body.meta.total).toBe(2);   // the two to her account's phone
    expect((await list({ q: '98765' })).body.meta.total).toBe(2);
    expect((await list({ q: 'kb-wa-001' })).body.meta.total).toBe(3);
  });

  it('says when no delivery or read receipts have ever arrived', async () => {
    expect((await list()).body.meta.receipts).toBe(false);
    await testPool.query("UPDATE whatsapp_notifications SET status = 'read' WHERE template_name = 'kb_login_link'");
    expect((await list()).body.meta.receipts).toBe(true);
  });
});
