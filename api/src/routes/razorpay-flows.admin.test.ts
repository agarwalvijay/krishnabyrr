// Admin Razorpay payment flows: capture, void, cancel with refund, partial
// refund, rollback on refund failure. Checkout verification: razorpay-verify.test.ts.

import request from 'supertest';
import { Pool } from 'pg';

const mockCapture = jest.fn();
const mockRefund = jest.fn();

jest.mock('razorpay', () => {
  return jest.fn().mockImplementation(() => ({
    payments: {
      capture: mockCapture,
      refund:  mockRefund,
    },
  }));
});

import app from '../app';
import { closeRedis } from '../redis';
import { setupRazorpayFixture, type RazorpayFixture, type OrderOverrides } from '../test/razorpay-fixture';

let fx: RazorpayFixture;
let db: Pool;
let adminToken: string;
let productId: string;
const makeOrder = (o: OrderOverrides) => fx.makeOrder(o);

async function waitForRefundLedger(orderId: string): Promise<number> {
  for (let i = 0; i < 20; i++) {
    const { rows } = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM order_refunds WHERE order_id = $1`,
      [orderId],
    );
    const count = parseInt(rows[0].count, 10);
    if (count > 0) return count;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return 0;
}

beforeAll(async () => {
  fx = await setupRazorpayFixture();
  ({ db, adminToken, productId } = fx);
});

beforeEach(async () => {
  jest.clearAllMocks();
  mockCapture.mockResolvedValue({ id: 'pay_capture_ok' });
  mockRefund.mockResolvedValue({ id: 'rfnd_test_ok' });
  await fx.reset();
});

afterAll(async () => {
  await fx.close();
  await closeRedis();
});

describe('Razorpay admin payment flows', () => {
  it('captures an authorized Razorpay payment and records captured_amount', async () => {
    const order = await makeOrder({ orderNumber: 'KB-RZP-CAPTURE', total: 1250 });

    const res = await request(app)
      .post(`/api/admin/orders/${order.id}/capture`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ amount: 900 });

    expect(res.status).toBe(200);
    expect(mockCapture).toHaveBeenCalledWith('pay_KB-RZP-CAPTURE', 90000, 'INR');
    expect(res.body.data.payment_status).toBe('paid');
    expect(parseFloat(res.body.data.captured_amount)).toBe(900);

    const { rows: [saved] } = await db.query<{ payment_status: string; captured_amount: string }>(
      `SELECT payment_status, captured_amount::text FROM orders WHERE id = $1`,
      [order.id],
    );
    expect(saved.payment_status).toBe('paid');
    expect(parseFloat(saved.captured_amount)).toBe(900);
  });

  it('voids an authorized payment, cancels the order, and restores inventory', async () => {
    const order = await makeOrder({ orderNumber: 'KB-RZP-VOID', stockQty: 4 });

    const res = await request(app)
      .post(`/api/admin/orders/${order.id}/void`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.data.payment_status).toBe('voided');
    expect(res.body.data.fulfillment_status).toBe('cancelled');

    const { rows: [product] } = await db.query<{ stock_qty: number }>(
      `SELECT stock_qty FROM products WHERE id = $1`,
      [productId],
    );
    expect(product.stock_qty).toBe(5);

    const { rows: logs } = await db.query(
      `SELECT change_type, qty_change FROM inventory_log WHERE order_id = $1 ORDER BY created_at`,
      [order.id],
    );
    expect(logs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ change_type: 'order_cancelled', qty_change: 1 }),
      ]),
    );
  });

  it('cancels a paid Razorpay order, issues a full refund, restores inventory, and records refund history', async () => {
    const order = await makeOrder({
      orderNumber: 'KB-RZP-CANCEL',
      paymentStatus: 'paid',
      total: 1500,
      capturedAmount: 1500,
      stockQty: 4,
    });
    mockRefund.mockResolvedValueOnce({ id: 'rfnd_cancel_full' });

    const res = await request(app)
      .post(`/api/admin/orders/${order.id}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});

    expect(res.status).toBe(200);
    expect(mockRefund).toHaveBeenCalledWith(
      'pay_KB-RZP-CANCEL',
      expect.objectContaining({ amount: 150000, speed: 'normal' }),
    );
    expect(res.body.data.payment_status).toBe('refunded');
    expect(res.body.data.fulfillment_status).toBe('cancelled');
    expect(parseFloat(res.body.data.refunded_amount)).toBe(1500);

    const ledgerCount = await waitForRefundLedger(order.id);
    expect(ledgerCount).toBe(1);

    const { rows: [product] } = await db.query<{ stock_qty: number }>(
      `SELECT stock_qty FROM products WHERE id = $1`,
      [productId],
    );
    expect(product.stock_qty).toBe(5);
  });

  it('a full refund of an unshipped order also cancels it and puts the stock back', async () => {
    const order = await makeOrder({
      orderNumber: 'KB-RZP-FULLREF', paymentStatus: 'paid', total: 900, capturedAmount: 900, stockQty: 4,
    });
    const res = await request(app)
      .post(`/api/admin/orders/${order.id}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.data.payment_status).toBe('refunded');
    expect(res.body.data.fulfillment_status).toBe('cancelled');
    expect(res.body.data.cancelled).toBe(true);
    const { rows: [product] } = await db.query<{ stock_qty: number }>('SELECT stock_qty FROM products WHERE id = $1', [productId]);
    expect(product.stock_qty).toBe(5);
  });

  it('a full refund of a shipped order does not cancel it or touch stock', async () => {
    const order = await makeOrder({
      orderNumber: 'KB-RZP-SHIPREF', paymentStatus: 'paid', fulfillmentStatus: 'fulfilled',
      total: 900, capturedAmount: 900, stockQty: 4,
    });
    const res = await request(app)
      .post(`/api/admin/orders/${order.id}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.data.payment_status).toBe('refunded');
    expect(res.body.data.fulfillment_status).toBe('fulfilled');
    const { rows: [product] } = await db.query<{ stock_qty: number }>('SELECT stock_qty FROM products WHERE id = $1', [productId]);
    expect(product.stock_qty).toBe(4);
  });

  it('will not mark an order shipped until its payment is captured', async () => {
    const order = await makeOrder({ orderNumber: 'KB-RZP-SHIPAUTH' });
    const ship = () => request(app)
      .patch(`/api/admin/orders/${order.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ fulfillment_status: 'fulfilled', courier_name: 'Delhivery' });

    const early = await ship();
    expect(early.status).toBe(422);
    expect(early.body.error.code).toBe('NOT_PAID');

    const cap = await request(app).post(`/api/admin/orders/${order.id}/capture`).set('Authorization', `Bearer ${adminToken}`).send({});
    expect(cap.status).toBe(200);
    expect((await ship()).status).toBe(200);
  });

  it('cancelling goes through Cancel Order, and a cancelled order cannot be reopened', async () => {
    const order = await makeOrder({ orderNumber: 'KB-RZP-NOREOPEN', paymentStatus: 'paid', capturedAmount: 1000 });
    const patch = (body: Record<string, unknown>) => request(app)
      .patch(`/api/admin/orders/${order.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send(body);

    const viaDropdown = await patch({ fulfillment_status: 'cancelled' });
    expect(viaDropdown.status).toBe(422);
    expect(viaDropdown.body.error.code).toBe('USE_CANCEL');

    expect((await request(app).post(`/api/admin/orders/${order.id}/cancel`).set('Authorization', `Bearer ${adminToken}`).send({})).status).toBe(200);

    const reopen = await patch({ fulfillment_status: 'unfulfilled' });
    expect(reopen.status).toBe(409);
    expect(reopen.body.error.code).toBe('ORDER_CANCELLED');

    // Notes can still be saved on it (the screen sends the unchanged status too).
    const notes = await patch({ fulfillment_status: 'cancelled', admin_notes: 'customer changed mind' });
    expect(notes.status).toBe(200);
    expect(notes.body.data.fulfillment_status).toBe('cancelled');
  });

  it('issues a partial refund while keeping payment_status paid and recording the refund ledger', async () => {
    const order = await makeOrder({
      orderNumber: 'KB-RZP-PARTIAL',
      paymentStatus: 'paid',
      total: 1200,
      capturedAmount: 1200,
    });
    mockRefund.mockResolvedValueOnce({ id: 'rfnd_partial_300' });

    const res = await request(app)
      .post(`/api/admin/orders/${order.id}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ amount: 300 });

    expect(res.status).toBe(200);
    expect(mockRefund).toHaveBeenCalledWith(
      'pay_KB-RZP-PARTIAL',
      expect.objectContaining({ amount: 30000, speed: 'normal' }),
    );
    expect(res.body.data.payment_status).toBe('paid');
    expect(parseFloat(res.body.data.refunded_amount)).toBe(300);

    const { rows: [refund] } = await db.query<{ amount: string; razorpay_refund_id: string }>(
      `SELECT amount::text, razorpay_refund_id FROM order_refunds WHERE order_id = $1`,
      [order.id],
    );
    expect(parseFloat(refund.amount)).toBe(300);
    expect(refund.razorpay_refund_id).toBe('rfnd_partial_300');
  });

  it('rolls back atomically when Razorpay refund fails during cancel (no state change, no ledger row)', async () => {
    const order = await makeOrder({
      orderNumber: 'KB-RZP-RFAIL',
      paymentStatus: 'paid',
      total: 1500,
      capturedAmount: 1500,
      stockQty: 4,
    });
    mockRefund.mockRejectedValueOnce({
      error: { code: 'BAD_REQUEST_ERROR', description: 'Refund not allowed' },
    });

    const res = await request(app)
      .post(`/api/admin/orders/${order.id}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('REFUND_FAILED');
    expect(mockRefund).toHaveBeenCalledTimes(1);

    const { rows: [saved] } = await db.query<{
      payment_status: string;
      fulfillment_status: string;
      refunded_amount: string;
    }>(
      `SELECT payment_status, fulfillment_status, refunded_amount::text FROM orders WHERE id = $1`,
      [order.id],
    );
    expect(saved.payment_status).toBe('paid');
    expect(saved.fulfillment_status).toBe('unfulfilled');
    expect(parseFloat(saved.refunded_amount)).toBe(0);

    const { rows: ledger } = await db.query(
      `SELECT id FROM order_refunds WHERE order_id = $1`,
      [order.id],
    );
    expect(ledger).toHaveLength(0);

    const { rows: [product] } = await db.query<{ stock_qty: number }>(
      `SELECT stock_qty FROM products WHERE id = $1`,
      [productId],
    );
    expect(product.stock_qty).toBe(4);
  });

  it('cancels with force_no_refund without calling Razorpay (manual refund path)', async () => {
    const order = await makeOrder({
      orderNumber: 'KB-RZP-FORCE',
      paymentStatus: 'paid',
      total: 1500,
      capturedAmount: 1500,
      stockQty: 4,
    });

    const res = await request(app)
      .post(`/api/admin/orders/${order.id}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ force_no_refund: true });

    expect(res.status).toBe(200);
    expect(mockRefund).not.toHaveBeenCalled();
    expect(res.body.data.fulfillment_status).toBe('cancelled');
    // Payment status stays 'paid' — admin asserts they handled the refund manually.
    expect(res.body.data.payment_status).toBe('paid');
    expect(parseFloat(res.body.data.refunded_amount)).toBe(0);
    expect(res.body.data.refund_warning).toMatch(/force_no_refund|manually/i);

    const { rows: [product] } = await db.query<{ stock_qty: number }>(
      `SELECT stock_qty FROM products WHERE id = $1`,
      [productId],
    );
    expect(product.stock_qty).toBe(5);
  });
});
