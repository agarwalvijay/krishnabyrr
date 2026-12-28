// Checkout: Razorpay payment verification from the browser (verify-payment).
// Admin capture/refund flows: razorpay-flows.admin.test.ts.

import request from 'supertest';
import { Pool } from 'pg';

jest.mock('razorpay', () => jest.fn().mockImplementation(() => ({})));

import app from '../app';
import { closeRedis } from '../redis';
import { setupRazorpayFixture, signRazorpay, type RazorpayFixture, type OrderOverrides } from '../test/razorpay-fixture';

let fx: RazorpayFixture;
let db: Pool;
const makeOrder = (o: OrderOverrides) => fx.makeOrder(o);

beforeAll(async () => {
  fx = await setupRazorpayFixture();
  db = fx.db;
});

beforeEach(async () => { await fx.reset(); });

afterAll(async () => {
  await fx.close();
  await closeRedis();
});

describe('Razorpay verification safety', () => {
  it('is idempotent for the same pending order/payment verification', async () => {
    const order = await makeOrder({
      orderNumber: 'KB-RZP-VERIFY',
      paymentStatus: 'pending',
      razorpayOrderId: 'order_verify_safe',
      razorpayPaymentId: null,
    });
    const body = {
      razorpay_order_id:   'order_verify_safe',
      razorpay_payment_id: 'pay_verify_safe',
      razorpay_signature:  signRazorpay('order_verify_safe', 'pay_verify_safe'),
    };

    const first = await request(app).post(`/api/orders/${order.order_number}/verify-payment`).send(body);
    const second = await request(app).post(`/api/orders/${order.order_number}/verify-payment`).send(body);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body.data.payment_status).toBe('authorized');
  });

  it('does not reopen a terminal paid/refunded/cancelled order on stale verify-payment retry', async () => {
    const order = await makeOrder({
      orderNumber: 'KB-RZP-STALE',
      paymentStatus: 'refunded',
      fulfillmentStatus: 'cancelled',
      razorpayOrderId: 'order_stale_retry',
      razorpayPaymentId: 'pay_stale_retry',
      capturedAmount: 1000,
      refundedAmount: 1000,
    });

    const res = await request(app)
      .post(`/api/orders/${order.order_number}/verify-payment`)
      .send({
        razorpay_order_id:   'order_stale_retry',
        razorpay_payment_id: 'pay_stale_retry',
        razorpay_signature:  signRazorpay('order_stale_retry', 'pay_stale_retry'),
      });

    expect(res.status).toBe(409);

    const { rows: [saved] } = await db.query<{ payment_status: string; fulfillment_status: string }>(
      `SELECT payment_status, fulfillment_status FROM orders WHERE id = $1`,
      [order.id],
    );
    expect(saved.payment_status).toBe('refunded');
    expect(saved.fulfillment_status).toBe('cancelled');
  });
});
