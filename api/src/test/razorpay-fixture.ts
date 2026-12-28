// Shared setup for the Razorpay integration tests: the admin payment flows
// (razorpay-flows.admin.test.ts) and checkout verification
// (razorpay-verify.test.ts). Each test file still declares its own
// jest.mock('razorpay', …), since mocks must be hoisted in the test file.

import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { Pool } from 'pg';
import { createTestPool } from '../db/client';

export const RAZORPAY_SECRET = 'test-razorpay-secret';

export function signRazorpay(orderId: string, paymentId: string): string {
  return crypto
    .createHmac('sha256', RAZORPAY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
}

export interface OrderOverrides {
  orderNumber: string;
  paymentStatus?: string;
  fulfillmentStatus?: string;
  total?: number;
  capturedAmount?: number | null;
  refundedAmount?: number;
  razorpayOrderId?: string | null;
  razorpayPaymentId?: string | null;
  stockQty?: number;
}

export interface RazorpayFixture {
  db: Pool;
  adminToken: string;
  productId: string;
  /** Inserts a Razorpay order for one unit of the test product (order numbers must start KB-RZP-). */
  makeOrder(o: OrderOverrides): Promise<{ id: string; order_number: string }>;
  /** Deletes the KB-RZP-% orders and their refunds and inventory rows, and resets the product. */
  reset(): Promise<void>;
  close(): Promise<void>;
}

export async function setupRazorpayFixture(): Promise<RazorpayFixture> {
  process.env.RAZORPAY_KEY_ID = 'rzp_test_key';
  process.env.RAZORPAY_KEY_SECRET = RAZORPAY_SECRET;

  const db = createTestPool();

  // Keep compatible with the repo's integration-test pattern: assume the test
  // DB schema exists, and only make the Razorpay-era columns/tables
  // idempotently available when a file runs in isolation.
  await db.query(`
    ALTER TABLE orders
      ADD COLUMN IF NOT EXISTS razorpay_order_id VARCHAR(100),
      ADD COLUMN IF NOT EXISTS razorpay_payment_id VARCHAR(100),
      ADD COLUMN IF NOT EXISTS refunded_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS razorpay_refund_id VARCHAR(100),
      ADD COLUMN IF NOT EXISTS phonepe_transaction_id VARCHAR(100),
      ADD COLUMN IF NOT EXISTS razorpay_authorized_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS captured_amount NUMERIC(10,2)
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS order_refunds (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      amount NUMERIC(10,2) NOT NULL,
      razorpay_refund_id TEXT,
      notes TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await db.query(`
    INSERT INTO admin_users (email, name, role, password_hash, is_active)
    VALUES ('super@krishnabyrr.com', 'Super Admin', 'super_admin', 'x', true)
    ON CONFLICT (email) DO NOTHING
  `);
  await db.query(`
    INSERT INTO products (name, slug, sku, mrp, sale_price, stock_qty, status)
    VALUES ('Razorpay Test Product', 'razorpay-test-product', 'RZP-TEST-SKU', 1000, NULL, 5, 'active')
    ON CONFLICT (sku) DO UPDATE SET status = 'active', stock_qty = 5
  `);

  const { rows: [admin] } = await db.query(`SELECT id FROM admin_users WHERE email = 'super@krishnabyrr.com'`);
  const adminToken = jwt.sign(
    { id: admin.id, email: 'super@krishnabyrr.com', role: 'super_admin' },
    process.env.JWT_SECRET as string,
    { expiresIn: '1h' },
  );
  const { rows: [product] } = await db.query<{ id: string }>(`SELECT id FROM products WHERE sku = 'RZP-TEST-SKU'`);
  const productId = product.id;

  async function makeOrder(o: OrderOverrides) {
    const total             = o.total ?? 1000;
    const stockQty          = o.stockQty ?? 5;
    const paymentStatus     = o.paymentStatus ?? 'authorized';
    const fulfillmentStatus = o.fulfillmentStatus ?? 'unfulfilled';
    const razorpayOrderId   = o.razorpayOrderId ?? `order_${o.orderNumber}`;
    const razorpayPaymentId = o.razorpayPaymentId ?? `pay_${o.orderNumber}`;

    await db.query(`UPDATE products SET stock_qty = $1, status = 'active' WHERE id = $2`, [stockQty, productId]);

    const { rows: [order] } = await db.query<{ id: string; order_number: string }>(
      `INSERT INTO orders (
         order_number, line_items, subtotal, discount_amount, shipping_amount,
         gst_amount, total, payment_status, payment_method, fulfillment_status,
         shipping_address, policy_snapshot, razorpay_order_id, razorpay_payment_id,
         captured_amount, refunded_amount
       )
       VALUES (
         $1, $2, $3, 0, 0,
         0, $3, $4, 'razorpay', $5,
         $6, '{}', $7, $8,
         $9, $10
       )
       RETURNING id, order_number`,
      [
        o.orderNumber,
        JSON.stringify([{ product_id: productId, quantity: 1, name: 'Test Product' }]),
        total,
        paymentStatus,
        fulfillmentStatus,
        JSON.stringify({ name: 'Test Buyer', phone: '9876543210', pincode: '110001' }),
        razorpayOrderId,
        razorpayPaymentId,
        o.capturedAmount ?? null,
        o.refundedAmount ?? 0,
      ],
    );

    await db.query(
      `INSERT INTO inventory_log (product_id, change_type, qty_before, qty_change, qty_after, reason, order_id)
       VALUES ($1, 'order_placed', $2, -1, $3, $4, $5)`,
      [productId, stockQty + 1, stockQty, `Order ${o.orderNumber}`, order.id],
    );
    return order;
  }

  // Scoped to test rows only, so this is safe alongside other suites.
  async function cleanup() {
    await db.query(`DELETE FROM order_refunds WHERE order_id IN (SELECT id FROM orders WHERE order_number LIKE 'KB-RZP-%')`);
    await db.query(`DELETE FROM inventory_log WHERE order_id IN (SELECT id FROM orders WHERE order_number LIKE 'KB-RZP-%')`);
    await db.query(`DELETE FROM orders WHERE order_number LIKE 'KB-RZP-%'`);
  }

  return {
    db,
    adminToken,
    productId,
    makeOrder,
    async reset() {
      await cleanup();
      await db.query(`UPDATE products SET stock_qty = 5, status = 'active' WHERE id = $1`, [productId]);
    },
    async close() {
      await cleanup();
      await db.query(`UPDATE products SET status = 'draft' WHERE id = $1`, [productId]);
      await db.end();
    },
  };
}
