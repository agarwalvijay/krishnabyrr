/**
 * Accounts: sales, refunds and GST for a date range, in Indian time.
 */

import { Pool } from 'pg';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import { dropAndRecreateSchema, runMigrations } from '../db/migrate';
import { runSeed } from '../db/seed';
import { closeRedis } from '../redis';

const testPool = new Pool({
  host: process.env.DB_HOST ?? 'localhost',
  port: parseInt(process.env.DB_PORT ?? '5432', 10),
  user: process.env.DB_USER ?? 'vijayagarwal',
  password: process.env.DB_PASSWORD ?? undefined,
  database: 'krishnabyrr_test',
});
const JWT_SECRET = process.env.JWT_SECRET ?? 'test-secret-do-not-use-in-prod';
let owner: string;
let staff: string;
let orderA: string;

async function order(o: { num: string; at: string; state: string; total: number; status?: string; gstin?: string; rate?: number }) {
  const rate = o.rate ?? 5;
  const { rows: [row] } = await testPool.query<{ id: string }>(
    `INSERT INTO orders (order_number, line_items, subtotal, discount_amount, shipping_amount, gst_amount, total,
                         payment_status, payment_method, fulfillment_status, shipping_address, policy_snapshot, billing_gstin, created_at)
     VALUES ($1, $2, $3, 0, 0, 0, $3, $4, 'razorpay', 'fulfilled', $5, '{}', $6, $7::timestamptz) RETURNING id`,
    [o.num, JSON.stringify([{ name: 'Saree', sku: 'S1', hsn_code: '5007', gst_rate: rate, quantity: 1, line_total: o.total }]),
     o.total, o.status ?? 'paid', JSON.stringify({ name: `Buyer ${o.num}`, state: o.state, city: 'X', pincode: '110001' }),
     o.gstin ?? null, o.at],
  );
  return row.id;
}

const report = (from: string, to: string, group = 'day', token = owner) =>
  request(app).get(`/api/admin/accounts/report?from=${from}&to=${to}&group=${group}`).set('Authorization', `Bearer ${token}`);

beforeAll(async () => {
  await dropAndRecreateSchema(testPool);
  await runMigrations(testPool);
  await runSeed(testPool);
  const { rows: [a] } = await testPool.query(`SELECT id FROM admin_users WHERE email = 'super@krishnabyrr.com'`);
  owner = jwt.sign({ id: a.id, email: 'super@krishnabyrr.com', role: 'super_admin' }, JWT_SECRET, { expiresIn: '1h' });
  const { rows: [st] } = await testPool.query(
    `INSERT INTO admin_users (email, name, role, password_hash, is_active)
     VALUES ('staff-acc@krishnabyrr.com', 'Staff', 'order_manager', 'x', true) RETURNING id`);
  staff = jwt.sign({ id: st.id, email: 'staff-acc@krishnabyrr.com', role: 'order_manager' }, JWT_SECRET, { expiresIn: '1h' });
  await testPool.query(
    `INSERT INTO settings (key, value) VALUES ('merchant_state', '"Delhi"'), ('merchant_gstin', '"07AAAAA0000A1Z5"')
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);

  orderA = await order({ num: 'KB-ACC-001', at: '2027-01-10 10:00+05:30', state: 'Delhi', total: 1050 });
  await order({ num: 'KB-ACC-002', at: '2027-01-20 10:00+05:30', state: 'Maharashtra', total: 2100, gstin: '27ABCDE1234F1Z5' });
  await order({ num: 'KB-ACC-003', at: '2027-01-21 10:00+05:30', state: 'Karnataka', total: 2100, status: 'failed' });
  await order({ num: 'KB-ACC-004', at: '2027-01-31 23:30+05:30', state: 'Karnataka', total: 525 });   // still January in India
  await order({ num: 'KB-ACC-005', at: '2027-02-01 00:30+05:30', state: 'Karnataka', total: 525 });   // February in India
  await testPool.query(
    `INSERT INTO order_refunds (order_id, amount, notes, created_at) VALUES ($1, 525, 'Defect, no replacement', '2027-02-05 12:00+05:30')`,
    [orderA]);
});

afterAll(async () => {
  await testPool.end();
  await closeRedis();
});

describe('accounts report', () => {
  it('is for the owner only', async () => {
    expect((await report('2027-01-01', '2027-01-31', 'day', staff)).status).toBe(403);
  });

  it('counts sales on their Indian date, and splits GST by place of supply', async () => {
    const res = await report('2027-01-01', '2027-01-31');
    expect(res.status).toBe(200);
    const r = res.body.data;
    expect(r.summary).toMatchObject({ orders: 3, sales: 3675, refunds: 0, net: 3675 });
    // Delhi: CGST + SGST on 1050 at 5% (50 tax); others IGST (100 + 25)
    expect(r.summary.tax_on_sales).toMatchObject({ cgst: 25, sgst: 25, igst: 125, tax: 175 });
    expect(r.gstr3b.outward).toEqual({ taxable: 3500, igst: 125, cgst: 25, sgst: 25 });
    expect(r.gstr3b.interstate_unregistered).toEqual([{ place: '29-Karnataka', taxable: 500, igst: 25 }]);
    expect(r.gstr1.b2b).toEqual([expect.objectContaining({ gstin: '27ABCDE1234F1Z5', invoice: 'KB-ACC-002', place: '27-Maharashtra', rate: 5, taxable: 2000 })]);
    expect(r.gstr1.b2cs).toEqual([
      { place: '07-Delhi', rate: 5, taxable: 1000, tax: 50 },
      { place: '29-Karnataka', rate: 5, taxable: 500, tax: 25 },
    ]);
    expect(r.gstr1.hsn).toEqual([expect.objectContaining({ hsn: '5007', rate: 5, qty: 3, taxable: 3500 })]);
    expect(r.gstr1.docs[0]).toMatchObject({ from: 'KB-ACC-001', to: 'KB-ACC-004', total: 4, cancelled: 1 });
    expect(r.ledger.map((o: { invoice: string }) => o.invoice)).toEqual(['KB-ACC-001', 'KB-ACC-002', 'KB-ACC-004']);
  });

  it('a refund is a credit note in the month it is made, and comes off B2C and the GST', async () => {
    const r = (await report('2027-02-01', '2027-02-28')).body.data;
    expect(r.summary).toMatchObject({ orders: 1, sales: 525, refunds: 525, net: 0, credit_notes: 1 });
    expect(r.credit_notes[0]).toMatchObject({ invoice: 'KB-ACC-001', amount: 525, cgst: 12.5, sgst: 12.5, igst: 0 });
    expect(r.credit_notes[0].note).toMatch(/^CN-\d{6}$/);
    expect(r.gstr1.b2cs).toContainEqual({ place: '07-Delhi', rate: 5, taxable: -500, tax: -25 });
    expect(r.gstr3b.outward).toEqual({ taxable: 0, igst: 25, cgst: -12.5, sgst: -12.5 });
    expect(r.gstr1.docs).toContainEqual(expect.objectContaining({ nature: 'Credit Note', total: 1 }));
  });

  it('breaks a range down by month, quarter or financial year', async () => {
    const months = (await report('2027-01-01', '2027-02-28', 'month')).body.data.trend;
    expect(months.map((t: { label: string; net: number }) => [t.label, t.net])).toEqual([['Jan 2027', 3675], ['Feb 2027', 0]]);
    const q = (await report('2027-01-01', '2027-02-28', 'quarter')).body.data.trend;
    expect(q).toEqual([expect.objectContaining({ label: 'Q4 FY 2026-27 (Jan–Mar 2027)', orders: 4, sales: 4200, refunds: 525 })]);
    const fy = (await report('2027-01-01', '2027-02-28', 'year')).body.data.trend;
    expect(fy[0].label).toBe('FY 2026-27 (Apr 2026–Mar 2027)');
  });

  it('downloads GSTR-1 tables as CSV with the offline tool’s headings, and credit notes as PDF', async () => {
    const res = await request(app).get('/api/admin/accounts/csv?table=b2cs&from=2027-01-01&to=2027-01-31').set('Authorization', `Bearer ${owner}`);
    expect(res.status).toBe(200);
    expect(res.text.replace('\uFEFF', '').split('\r\n')).toEqual([
      'Type,Place Of Supply,Applicable % of Tax Rate,Rate,Taxable Value,Cess Amount,E-Commerce GSTIN',
      'OE,07-Delhi,,5,1000,0,', 'OE,29-Karnataka,,5,500,0,',
    ]);
    const b2b = await request(app).get('/api/admin/accounts/csv?table=b2b&from=2027-01-01&to=2027-01-31').set('Authorization', `Bearer ${owner}`);
    expect(b2b.text).toContain('27ABCDE1234F1Z5,Buyer KB-ACC-002,KB-ACC-002,20-Jan-2027,2100,27-Maharashtra,N,,Regular B2B,,5,2000,0');

    const feb = (await report('2027-02-01', '2027-02-28')).body.data;
    const pdf = await request(app).get(`/api/admin/accounts/credit-notes/${feb.credit_notes[0].id}/pdf`).set('Authorization', `Bearer ${owner}`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toMatch(/pdf/);
  });

  it('refuses a backwards range', async () => {
    expect((await report('2027-02-01', '2027-01-01')).status).toBe(422);
  });
});
