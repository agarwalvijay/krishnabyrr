import { Router } from 'express';
import pool from '../../db/client';
import { messageText, templateInfo, TEMPLATES } from '../../services/whatsapp-templates';

// GET /api/admin/whatsapp-messages: the WhatsApp messages the shop has sent,
// newest first, with their wording where it was saved.
//   customer_id   messages to that customer's phone, or about their orders
//   order_number  messages about that order or its exchanges
//   status        queued | sent | delivered | read | failed
//   template      a template name
//   q             phone digits, customer name, or order / exchange number
//   limit, offset paging (limit at most 100)

const router = Router();

const ORDER_OF = `COALESCE(w.metadata->>'order_number', split_part(w.metadata->>'exchange_number', '-EX-', 1))`;
const last10 = (col: string) => `right(regexp_replace(${col}, '\\D', '', 'g'), 10)`;

router.get('/', async (req, res, next) => {
  try {
    const { customer_id, order_number, status, template, q } = req.query as Record<string, string | undefined>;
    const limit  = Math.min(Math.max(parseInt(String(req.query.limit ?? '50'), 10) || 50, 1), 100);
    const offset = Math.max(parseInt(String(req.query.offset ?? '0'), 10) || 0, 0);

    const where: string[] = [];
    const args: unknown[] = [];
    const arg = (v: unknown) => { args.push(v); return `$${args.length}`; };

    if (customer_id) {
      const c = arg(customer_id);
      where.push(`w.template_name NOT LIKE 'kb\\_owner\\_%' AND (
        ${last10('w.phone')} = (SELECT ${last10('phone')} FROM customers WHERE id = ${c}::uuid AND phone IS NOT NULL)
        OR ${ORDER_OF} IN (SELECT order_number FROM orders WHERE customer_id = ${c}::uuid))`);
    }
    if (order_number) where.push(`${ORDER_OF} = ${arg(order_number)}`);
    if (status) where.push(`w.status = ${arg(status)}`);
    if (template) where.push(`w.template_name = ${arg(template)}`);
    if (q?.trim()) {
      const term = q.trim();
      const digits = term.replace(/\D/g, '');
      const like = arg(`%${term}%`);
      where.push(`(c.name ILIKE ${like} OR w.metadata->>'order_number' ILIKE ${like} OR w.metadata->>'exchange_number' ILIKE ${like}
        ${digits.length >= 4 ? `OR w.phone LIKE ${arg(`%${digits}%`)}` : ''})`);
    }

    const from = `
      FROM whatsapp_notifications w
      LEFT JOIN LATERAL (
        SELECT id, name FROM customers
        WHERE phone IS NOT NULL AND ${last10('phone')} = right(w.phone, 10)
        ORDER BY created_at LIMIT 1
      ) c ON true
      LEFT JOIN orders o ON o.order_number = ${ORDER_OF}
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;

    const [{ rows }, { rows: [{ total }] }, { rows: [{ receipts }] }] = await Promise.all([
      pool.query(
        `SELECT w.id, w.phone, w.template_name, w.status, w.error_msg, w.metadata, w.body_params,
                w.created_at, w.updated_at, c.id AS customer_id, c.name AS customer_name, o.id AS order_id,
                ${ORDER_OF} AS order_number
         ${from}
         ORDER BY w.created_at DESC
         LIMIT ${arg(limit)} OFFSET ${arg(offset)}`,
        args,
      ),
      pool.query<{ total: number }>(`SELECT COUNT(*)::int AS total ${from}`, args.slice(0, args.length - 2)),
      // Delivered and read come only from Meta's webhook: none at all means it is not set up.
      pool.query<{ receipts: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM whatsapp_notifications WHERE status IN ('delivered', 'read')) AS receipts`),
    ]);

    res.json({
      data: rows.map((r) => {
        const t = templateInfo(r.template_name);
        return {
          id:              r.id,
          phone:           r.phone,
          to:              t.to,
          template_name:   r.template_name,
          label:           t.label,
          text:            messageText(r.template_name, r.body_params),
          link_button:     t.link ?? null,
          status:          r.status,
          error_msg:       r.error_msg,
          exchange_number: r.metadata?.exchange_number ?? null,
          order_number:    r.order_number,
          order_id:        r.order_id,
          customer_id:     r.customer_id,
          customer_name:   r.customer_name,
          created_at:      r.created_at,
          updated_at:      r.updated_at,
        };
      }),
      meta: {
        total,
        limit,
        offset,
        receipts,
        templates: Object.entries(TEMPLATES).map(([name, t]) => ({ name, label: t.label, to: t.to })),
      },
    });
  } catch (err) { next(err); }
});

export default router;
