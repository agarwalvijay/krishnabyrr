import type { PoolClient } from 'pg';
import { refreshStorefrontSoon } from './storefront-refresh';

/**
 * Gives back what an order took when it was created: its stock, its coupon use
 * and its share of the customer's order count and lifetime value. Every way an
 * order ends without a sale uses this: an admin cancel or void, an abandoned
 * checkout, and a payment Razorpay refunded before it was captured.
 *
 * Runs inside the caller's transaction. Safe to call twice for one order: the
 * stock and the customer's totals are given back only if no earlier release
 * logged one ('order_cancelled' in inventory_log), and a coupon use only while
 * its redemption row still exists.
 */
export interface ReleasableOrder {
  id: string;
  order_number: string;
  customer_id: string | null;
  total: string | number;
  coupon_code: string | null;
  line_items: Array<{ product_id: string; quantity: number }>;
}

export async function releaseOrderHolds(
  client: PoolClient,
  order: ReleasableOrder,
  opts: { reason: string; adminUserId?: string | null },
): Promise<{ stockRestored: boolean }> {
  const { rows: [{ exists: alreadyReleased }] } = await client.query<{ exists: boolean }>(
    `SELECT EXISTS(SELECT 1 FROM inventory_log
                    WHERE order_id = $1 AND change_type = 'order_cancelled') AS exists`,
    [order.id],
  );

  if (!alreadyReleased) {
    for (const item of order.line_items ?? []) {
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
      refreshStorefrontSoon(); // a sold-out piece may be back
      await client.query(
        `INSERT INTO inventory_log
           (product_id, change_type, qty_before, qty_change, qty_after, reason, order_id, admin_user_id)
         VALUES ($1, 'order_cancelled', $2, $3, $4, $5, $6, $7)`,
        [item.product_id, prod.stock_qty, item.quantity, qtyAfter, opts.reason, order.id, opts.adminUserId ?? null],
      );
    }

    if (order.customer_id) {
      await client.query(
        `UPDATE customers
            SET total_orders   = GREATEST(total_orders - 1, 0),
                lifetime_value = GREATEST(lifetime_value - $1, 0),
                updated_at     = NOW()
          WHERE id = $2`,
        [Number(order.total), order.customer_id],
      );
    }
  }

  if (order.coupon_code) {
    const { rowCount } = await client.query('DELETE FROM coupon_redemptions WHERE order_id = $1', [order.id]);
    if (rowCount) {
      await client.query(
        `UPDATE coupons SET current_use_count = GREATEST(current_use_count - 1, 0), updated_at = NOW()
          WHERE LOWER(code) = LOWER($1)`,
        [order.coupon_code],
      );
    }
  }

  return { stockRestored: !alreadyReleased };
}
