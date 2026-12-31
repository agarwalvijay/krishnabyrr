import { Router } from 'express';
import pool from '../../db/client';
import { requireAuth } from '../../middleware/auth';
import { readBackupStatus } from '../../services/backup-status';

const router = Router();

// GET /api/admin/dashboard
router.get('/', requireAuth, async (_req, res, next) => {
  try {
    const [revenue, orders, products, customers, recentOrders, toCapture] = await Promise.all([
      // Earnings: today / this month / all time. Sales are the money taken on
      // orders placed in the period (paid, including ones refunded since);
      // refunds are those made in the period. The headline is what is left.
      pool.query<{
        today: string; this_month: string; all_time: string;
        today_sales: string; month_sales: string; all_sales: string;
        today_refunds: string; month_refunds: string; all_refunds: string;
        today_count: number; month_count: number;
      }>(`
        WITH sales AS (
          SELECT
            COALESCE(SUM(COALESCE(captured_amount, total)) FILTER (WHERE created_at >= CURRENT_DATE),              0) AS today,
            COALESCE(SUM(COALESCE(captured_amount, total)) FILTER (WHERE created_at >= date_trunc('month', NOW())), 0) AS month,
            COALESCE(SUM(COALESCE(captured_amount, total)),                                                         0) AS all_time,
            COUNT(*) FILTER (WHERE created_at >= CURRENT_DATE)::int                                                    AS today_count,
            COUNT(*) FILTER (WHERE created_at >= date_trunc('month', NOW()))::int                                      AS month_count
          FROM orders
          WHERE payment_status IN ('paid', 'refunded')
        ), refunds AS (
          SELECT
            COALESCE(SUM(amount) FILTER (WHERE created_at >= CURRENT_DATE),              0) AS today,
            COALESCE(SUM(amount) FILTER (WHERE created_at >= date_trunc('month', NOW())), 0) AS month,
            COALESCE(SUM(amount),                                                         0) AS all_time
          FROM order_refunds
        )
        SELECT
          (s.today    - r.today)::numeric    AS today,
          (s.month    - r.month)::numeric    AS this_month,
          (s.all_time - r.all_time)::numeric AS all_time,
          s.today::numeric AS today_sales,  s.month::numeric AS month_sales,  s.all_time::numeric AS all_sales,
          r.today::numeric AS today_refunds, r.month::numeric AS month_refunds, r.all_time::numeric AS all_refunds,
          s.today_count, s.month_count
        FROM sales s, refunds r
      `),

      // Order counts by status
      pool.query<{
        total: number; pending: number; fulfilled: number; cancelled: number;
      }>(`
        SELECT
          COUNT(*)::int                                                             AS total,
          COUNT(*) FILTER (WHERE fulfillment_status = 'unfulfilled'
                             AND  payment_status    = 'paid')::int                 AS pending,
          COUNT(*) FILTER (WHERE fulfillment_status = 'fulfilled')::int            AS fulfilled,
          COUNT(*) FILTER (WHERE fulfillment_status = 'cancelled')::int            AS cancelled
        FROM orders
      `),

      // Product health
      pool.query<{
        active: number; low_stock: number; out_of_stock: number; draft: number;
      }>(`
        SELECT
          COUNT(*) FILTER (WHERE status = 'active')::int                                        AS active,
          COUNT(*) FILTER (WHERE status = 'active'
                             AND  stock_qty > 0
                             AND  stock_qty <= low_stock_threshold)::int                        AS low_stock,
          COUNT(*) FILTER (WHERE status = 'active' AND stock_qty = 0)::int                     AS out_of_stock,
          COUNT(*) FILTER (WHERE status = 'draft')::int                                         AS draft
        FROM products
      `),

      // Customer stats
      pool.query<{ total: number; new_this_month: number }>(`
        SELECT
          COUNT(*)::int                                                                   AS total,
          COUNT(*) FILTER (WHERE created_at >= date_trunc('month', NOW()))::int          AS new_this_month
        FROM customers
      `),

      // Recent orders
      pool.query(`
        SELECT
          id, order_number, created_at, total,
          payment_status, fulfillment_status,
          COALESCE(
            (SELECT name FROM customers WHERE id = o.customer_id),
            shipping_address->>'name'
          ) AS customer_name
        FROM orders o
        ORDER BY created_at DESC
        LIMIT 10
      `),

      // Razorpay payments authorized but not captured. Razorpay refunds one
      // 3 days after it was made; created_at is the order, a little before
      // the payment, so the deadline shown errs early.
      pool.query(`
        SELECT
          id, order_number, total, fulfillment_status,
          created_at + INTERVAL '3 days' AS capture_by,
          COALESCE(
            (SELECT name FROM customers WHERE id = o.customer_id),
            shipping_address->>'name'
          ) AS customer_name
        FROM orders o
        WHERE payment_method = 'razorpay' AND payment_status = 'authorized'
        ORDER BY created_at
        LIMIT 20
      `),
    ]);

    res.json({
      data: {
        revenue:       revenue.rows[0],
        orders:        orders.rows[0],
        products:      products.rows[0],
        customers:     customers.rows[0],
        recent_orders: recentOrders.rows,
        to_capture:    toCapture.rows,
      },
    });
  } catch (err) { next(err); }
});

// GET /api/admin/dashboard/backup: how the nightly backup went.
router.get('/backup', requireAuth, async (_req, res, next) => {
  try { res.json({ data: await readBackupStatus() }); } catch (err) { next(err); }
});

export default router;
