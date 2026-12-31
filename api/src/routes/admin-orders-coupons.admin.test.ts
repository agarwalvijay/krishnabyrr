/**
 * Tests for:
 *   GET  /api/admin/orders
 *   GET  /api/admin/orders/:id
 *   PATCH /api/admin/orders/:id
 *   GET  /api/admin/coupons
 *   POST /api/admin/coupons
 *   PUT  /api/admin/coupons/:id
 *   DELETE /api/admin/coupons/:id
 *   GET  /api/admin/homepage/blocks
 *   POST /api/admin/homepage/blocks
 *   PUT  /api/admin/homepage/blocks/:id
 *   DELETE /api/admin/homepage/blocks/:id
 *   GET  /api/admin/tag-groups
 *   POST /api/admin/tag-groups
 *   GET  /api/admin/settings
 *   PUT  /api/admin/settings
 */

import { Pool } from 'pg';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import { dropAndRecreateSchema, runMigrations } from '../db/migrate';
import { runSeed } from '../db/seed';
import { closeRedis } from '../redis';
import { sendOrderShipped } from '../services/whatsapp';

// The "shipped" WhatsApp is counted, not sent.
jest.mock('../services/whatsapp', () => ({
  ...jest.requireActual('../services/whatsapp'),
  sendOrderShipped: jest.fn(),
}));

const testPool = new Pool({
  host: process.env.DB_HOST ?? 'localhost',
  port: parseInt(process.env.DB_PORT ?? '5432', 10),
  user: process.env.DB_USER ?? 'vijayagarwal',
  password: process.env.DB_PASSWORD ?? undefined,
  database: 'krishnabyrr_test',
});

const JWT_SECRET = process.env.JWT_SECRET ?? 'test-secret-do-not-use-in-prod';

let adminToken: string;
let customerId: string;
let orderId: string;
let orderNumber: string;
let couponId: string;
let blockId: string;

beforeAll(async () => {
  await dropAndRecreateSchema(testPool);
  await runMigrations(testPool);
  await runSeed(testPool);

  const { rows: [admin] } = await testPool.query(
    `SELECT id FROM admin_users WHERE email = 'super@krishnabyrr.com'`
  );
  adminToken = jwt.sign(
    { id: admin.id, email: 'super@krishnabyrr.com', role: 'super_admin' },
    JWT_SECRET,
    { expiresIn: '1h' }
  );

  // Create a customer + order for order tests
  const { rows: [customer] } = await testPool.query(
    `INSERT INTO customers (email, name, password_hash)
     VALUES ('order-test@example.com', 'Order Test', 'x')
     RETURNING id`
  );
  customerId = customer.id;

  const { rows: [order] } = await testPool.query(
    `INSERT INTO orders (
       customer_id, order_number, line_items, subtotal, discount_amount,
       shipping_amount, gst_amount, total, payment_status,
       fulfillment_status, shipping_address, policy_snapshot
     )
     VALUES ($1, 'KB-TEST-001', '[]', 5000, 0, 80, 250, 5330, 'paid',
             'unfulfilled', '{"name": "Test User"}', '{}')
     RETURNING id, order_number`,
    [customerId]
  );
  orderId     = order.id;
  orderNumber = order.order_number;
}, 60_000);

afterAll(async () => {
  await testPool.query(`DELETE FROM orders WHERE order_number = 'KB-TEST-001'`);
  await testPool.query(`DELETE FROM customers WHERE id = $1`, [customerId]);
  await testPool.end();
  await closeRedis();
});

// ── Admin auth guard ──────────────────────────────────────────────────────────

describe('Admin auth guard', () => {
  it('returns 401 without token on /api/admin/orders', async () => {
    const res = await request(app).get('/api/admin/orders');
    expect(res.status).toBe(401);
  });

  it('returns 401 without token on /api/admin/coupons', async () => {
    const res = await request(app).get('/api/admin/coupons');
    expect(res.status).toBe(401);
  });
});

// ── GET /api/admin/orders ─────────────────────────────────────────────────────

describe('GET /api/admin/orders', () => {
  it('returns paginated orders', async () => {
    const res = await request(app)
      .get('/api/admin/orders')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.meta).toMatchObject({ page: 1, limit: 25 });
  });

  it('filters by payment_status=paid', async () => {
    const res = await request(app)
      .get('/api/admin/orders?payment_status=paid')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    for (const order of res.body.data) {
      expect(order.payment_status).toBe('paid');
    }
  });

  it('filters by order_number search', async () => {
    const res = await request(app)
      .get('/api/admin/orders?q=KB-TEST')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThanOrEqual(1);
    expect(res.body.data[0].order_number).toBe('KB-TEST-001');
  });

  it('hide_unpaid leaves out orders that ended with nothing charged, and counts them', async () => {
    const made = ['pending', 'failed', 'voided'];
    for (const [n, ps] of made.entries()) {
      await testPool.query(
        `INSERT INTO orders (customer_id, order_number, line_items, subtotal, discount_amount, shipping_amount,
           gst_amount, total, payment_status, fulfillment_status, shipping_address, policy_snapshot)
         VALUES ($1, $2, '[]', 100, 0, 0, 0, 100, $3, 'cancelled', '{"name": "Test User"}', '{}')`,
        [customerId, `KB-TEST-UNPAID-${n}`, ps],
      );
    }
    try {
      const all = await request(app).get('/api/admin/orders?q=KB-TEST&limit=100').set('Authorization', `Bearer ${adminToken}`);
      const shown = await request(app).get('/api/admin/orders?q=KB-TEST&limit=100&hide_unpaid=1').set('Authorization', `Bearer ${adminToken}`);
      const nums = (r: request.Response) => r.body.data.map((o: { order_number: string }) => o.order_number);
      expect(nums(all)).toEqual(expect.arrayContaining(['KB-TEST-UNPAID-0', 'KB-TEST-UNPAID-1', 'KB-TEST-UNPAID-2']));
      expect(nums(shown).filter((n: string) => n.startsWith('KB-TEST-UNPAID'))).toEqual([]);
      expect(nums(shown)).toContain('KB-TEST-001');
      expect(shown.body.meta.hidden_unpaid).toBe(3);
      expect(shown.body.meta.total).toBe(all.body.meta.total - 3);
    } finally {
      await testPool.query(`DELETE FROM orders WHERE order_number LIKE 'KB-TEST-UNPAID-%'`);
    }
  });
});

// ── GET /api/admin/orders/:id ─────────────────────────────────────────────────

describe('GET /api/admin/orders/:id', () => {
  it('returns order detail by ID', async () => {
    const res = await request(app)
      .get(`/api/admin/orders/${orderId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.order_number).toBe('KB-TEST-001');
    expect(Array.isArray(res.body.data.exchanges)).toBe(true);
  });

  it('returns order detail by order_number', async () => {
    const res = await request(app)
      .get(`/api/admin/orders/${orderNumber}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(orderId);
  });

  it("gives each item the product's main photo, and says when a product is gone", async () => {
    const { rows: [p] } = await testPool.query(
      "INSERT INTO products (name, slug, sku, mrp, status, stock_qty) VALUES ('Item Photo', 'item-photo', 'KB-ITEM-PHOTO', 1000, 'active', 1) RETURNING id");
    await testPool.query(
      `INSERT INTO product_images (product_id, gcs_path, display_order, is_primary)
       VALUES ($1, '/u/second.webp', 1, false), ($1, '/u/main.webp', 0, true)`, [p.id]);
    const gone = '00000000-0000-4000-8000-000000000001';
    const items = [
      { product_id: p.id, name: 'Item Photo', sku: 'KB-ITEM-PHOTO', quantity: 2, unit_price: 900, line_total: 1800 },
      { product_id: gone, name: 'Old piece', sku: 'KB-OLD', quantity: 1, unit_price: 500, line_total: 500 },
    ];
    await testPool.query('UPDATE orders SET line_items = $1 WHERE id = $2', [JSON.stringify(items), orderId]);
    try {
      const res = await request(app).get(`/api/admin/orders/${orderId}`).set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      expect(res.body.data.line_items).toEqual([
        expect.objectContaining({ product_id: p.id, quantity: 2, image: '/u/main.webp', product_exists: true }),
        expect.objectContaining({ product_id: gone, image: null, product_exists: false }),
      ]);
    } finally {
      await testPool.query("UPDATE orders SET line_items = '[]' WHERE id = $1", [orderId]);
      await testPool.query('DELETE FROM products WHERE id = $1', [p.id]);
    }
  });

  it('returns 404 for non-existent order', async () => {
    const res = await request(app)
      .get('/api/admin/orders/KB-NONEXISTENT-999')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
  });
});

// ── PATCH /api/admin/orders/:id ───────────────────────────────────────────────

describe('PATCH /api/admin/orders/:id', () => {
  it('updates fulfillment_status to fulfilled', async () => {
    const res = await request(app)
      .patch(`/api/admin/orders/${orderId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ fulfillment_status: 'fulfilled', courier_name: 'Test Courier' });
    expect(res.status).toBe(200);
    expect(res.body.data.fulfillment_status).toBe('fulfilled');
    expect(res.body.data.courier_name).toBe('Test Courier');
  });

  it('sends "shipped" only when the order first becomes fulfilled', async () => {
    const { rows: [o] } = await testPool.query(
      `INSERT INTO orders (
         customer_id, order_number, line_items, subtotal, discount_amount,
         shipping_amount, gst_amount, total, payment_status,
         fulfillment_status, shipping_address, policy_snapshot
       )
       VALUES ($1, 'KB-TEST-002', '[]', 100, 0, 0, 5, 105, 'paid',
               'unfulfilled', '{"name": "Ship Test", "phone": "+919999999999"}', '{}')
       RETURNING id`,
      [customerId]
    );
    const shipped = sendOrderShipped as jest.Mock;
    shipped.mockClear();
    const save = (body: Record<string, unknown>) => request(app)
      .patch(`/api/admin/orders/${o.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send(body);

    // The message goes out just after the response, so give it a moment.
    const settle = () => new Promise((r) => setTimeout(r, 300));
    expect((await save({ fulfillment_status: 'fulfilled', courier_name: 'Delhivery', tracking_number: 'T1' })).status).toBe(200);
    await settle();
    expect(shipped).toHaveBeenCalledTimes(1);
    expect(shipped.mock.calls[0][0]).toMatchObject({ courier: 'Delhivery', tracking: 'T1' });

    // Later saves of a fulfilled order (notes, a tracking fix) send nothing more.
    const again = await save({ fulfillment_status: 'fulfilled', admin_notes: 'packed in tissue', tracking_number: 'T2' });
    expect(again.status).toBe(200);
    expect(again.body.data.tracking_number).toBe('T2');
    expect(again.body.data.admin_notes).toBe('packed in tissue');
    await settle();
    expect(shipped).toHaveBeenCalledTimes(1);

    await testPool.query(`DELETE FROM orders WHERE id = $1`, [o.id]);
  });

  it('the exchange window starts when the order ships, once, with time for delivery', async () => {
    const { rows: [o] } = await testPool.query(
      `INSERT INTO orders (
         customer_id, order_number, line_items, subtotal, discount_amount,
         shipping_amount, gst_amount, total, payment_status,
         fulfillment_status, shipping_address, policy_snapshot, exchange_eligible_until
       )
       VALUES ($1, 'KB-TEST-003', '[]', 100, 0, 0, 5, 105, 'paid', 'unfulfilled', '{"name": "Window Test"}',
               '{"exchange_active": true, "exchange_window_days": 7}', NOW() - INTERVAL '1 day')
       RETURNING id`,
      [customerId]
    );
    const save = (body: Record<string, unknown>) => request(app)
      .patch(`/api/admin/orders/${o.id}`).set('Authorization', `Bearer ${adminToken}`).send(body);
    const until = async () => (await testPool.query(
      `SELECT (EXTRACT(EPOCH FROM (exchange_eligible_until - NOW())) / 86400)::float AS days FROM orders WHERE id = $1`, [o.id],
    )).rows[0].days as number;

    expect((await save({ fulfillment_status: 'fulfilled' })).status).toBe(200);
    const first = await until();
    expect(first).toBeGreaterThan(13.9); // 7 days of delivery: 7 + 7 days in transit
    expect(first).toBeLessThanOrEqual(14);

    await testPool.query(`UPDATE orders SET exchange_eligible_until = NOW() + INTERVAL '3 days' WHERE id = $1`, [o.id]);
    expect((await save({ fulfillment_status: 'fulfilled', admin_notes: 'later save' })).status).toBe(200);
    expect(await until()).toBeLessThan(3.01); // not restarted by a later save

    await testPool.query(`DELETE FROM orders WHERE id = $1`, [o.id]);
  });

  it('a save without payment_status leaves the payment status alone', async () => {
    const res = await request(app)
      .patch(`/api/admin/orders/${orderId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ fulfillment_status: 'fulfilled', admin_notes: 'note' });
    expect(res.status).toBe(200);
    expect(res.body.data.payment_status).toBe('paid');
  });

  it('rejects invalid payment_status', async () => {
    const res = await request(app)
      .patch(`/api/admin/orders/${orderId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ payment_status: 'INVALID_STATUS' });
    expect(res.status).toBe(422);
  });
});

// ── GET /api/admin/coupons ────────────────────────────────────────────────────

describe('GET /api/admin/coupons', () => {
  it('returns paginated coupons including seed data', async () => {
    const res = await request(app)
      .get('/api/admin/coupons')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.meta.total).toBeGreaterThanOrEqual(2); // WELCOME20 + FREESHIP from seed
  });

  it('filters by is_active=true', async () => {
    const res = await request(app)
      .get('/api/admin/coupons?is_active=true')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    for (const c of res.body.data) {
      expect(c.is_active).toBe(true);
    }
  });
});

// ── POST /api/admin/coupons ───────────────────────────────────────────────────

describe('POST /api/admin/coupons', () => {
  it('creates a new flat coupon', async () => {
    const res = await request(app)
      .post('/api/admin/coupons')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ code: 'TESTFLAT', type: 'flat', value: 200, max_uses_per_customer: 1 });
    expect(res.status).toBe(201);
    expect(res.body.data.code).toBe('TESTFLAT');
    expect(res.body.data.type).toBe('flat');
    couponId = res.body.data.id;
  });

  it('rejects duplicate code', async () => {
    const res = await request(app)
      .post('/api/admin/coupons')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ code: 'TESTFLAT', type: 'flat', value: 100 });
    expect(res.status).toBe(409);
  });

  it('rejects invalid type', async () => {
    const res = await request(app)
      .post('/api/admin/coupons')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ code: 'BADTYPE', type: 'invalid', value: 100 });
    expect(res.status).toBe(422);
  });
});

// ── PUT /api/admin/coupons/:id ────────────────────────────────────────────────

describe('PUT /api/admin/coupons/:id', () => {
  it('updates coupon is_active to false', async () => {
    const res = await request(app)
      .put(`/api/admin/coupons/${couponId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ is_active: false });
    expect(res.status).toBe(200);
    expect(res.body.data.is_active).toBe(false);
  });
});

// ── DELETE /api/admin/coupons/:id ─────────────────────────────────────────────

describe('DELETE /api/admin/coupons/:id', () => {
  it('deletes the coupon', async () => {
    const res = await request(app)
      .delete(`/api/admin/coupons/${couponId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.code).toBe('TESTFLAT');
  });

  it('returns 404 for already-deleted coupon', async () => {
    const res = await request(app)
      .delete(`/api/admin/coupons/${couponId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
  });
});

// ── Admin homepage CRUD ───────────────────────────────────────────────────────

describe('Admin homepage blocks CRUD', () => {
  it('GET /api/admin/homepage/blocks returns all blocks including inactive', async () => {
    const res = await request(app)
      .get('/api/admin/homepage/blocks')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
  });

  it('POST creates a product_section block', async () => {
    const res = await request(app)
      .post('/api/admin/homepage/blocks')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        type: 'product_section',
        display_order: 2,
        is_active: true,
        payload: { heading: 'Featured Silks', collection_slug: 'silks', limit: 4 },
      });
    expect(res.status).toBe(201);
    expect(res.body.data.type).toBe('product_section');
    expect(res.body.data.payload.heading).toBe('Featured Silks');
    blockId = res.body.data.id;
  });

  it('PUT updates block payload', async () => {
    const res = await request(app)
      .put(`/api/admin/homepage/blocks/${blockId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ payload: { heading: 'Updated Silks', collection_slug: 'silks', limit: 8 } });
    expect(res.status).toBe(200);
    expect(res.body.data.payload.heading).toBe('Updated Silks');
  });

  it('DELETE removes the block', async () => {
    const res = await request(app)
      .delete(`/api/admin/homepage/blocks/${blockId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(blockId);
  });

  it('rejects invalid block type', async () => {
    const res = await request(app)
      .post('/api/admin/homepage/blocks')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ type: 'invalid_type', payload: {} });
    expect(res.status).toBe(422);
  });

  it('starts with hidden "Shop by fabric" and "Shop by occasion" blocks', async () => {
    const res = await request(app)
      .get('/api/admin/homepage/blocks')
      .set('Authorization', `Bearer ${adminToken}`);
    const tiles = res.body.data.filter((b: { type: string }) => b.type.endsWith('_tiles'));
    expect(tiles.map((b: { type: string }) => b.type).sort()).toEqual(['fabric_tiles', 'occasion_tiles']);
    expect(tiles.every((b: { is_active: boolean }) => b.is_active === false)).toBe(true);
    const pub = await request(app).get('/api/homepage/blocks');
    expect(pub.body.data.some((b: { type: string }) => b.type.endsWith('_tiles'))).toBe(false);
  });

  it('creates, shows and edits a tile section', async () => {
    const created = await request(app)
      .post('/api/admin/homepage/blocks')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ type: 'occasion_tiles', is_active: false, payload: { heading: 'Dress for it', tiles: [] } });
    expect(created.status).toBe(201);
    const id = created.body.data.id;
    const shown = await request(app)
      .put(`/api/admin/homepage/blocks/${id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ is_active: true, payload: { heading: 'Dress for it', tiles: [{ tag_id: '00000000-0000-0000-0000-000000000000', label: 'Festive' }] } });
    expect(shown.status).toBe(200);
    expect(shown.body.data.is_active).toBe(true);
    expect(shown.body.data.payload.tiles[0].label).toBe('Festive');
    const pub = await request(app).get('/api/homepage/blocks');
    expect(pub.body.data.some((b: { id: string }) => b.id === id)).toBe(true);
    await request(app).delete(`/api/admin/homepage/blocks/${id}`).set('Authorization', `Bearer ${adminToken}`);
  });

  it('saves a tile picture as a web address', async () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const res = await request(app)
      .post('/api/admin/homepage/tile-image')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('image', png, { filename: 'tile.png', contentType: 'image/png' });
    expect(res.status).toBe(201);
    expect(res.body.data.path).toMatch(/^\/uploads\/[0-9a-f-]+\.webp$/);
  });

  it('tile picture upload needs a file', async () => {
    const res = await request(app)
      .post('/api/admin/homepage/tile-image')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(400);
  });
});

// ── GET /api/admin/tag-groups ─────────────────────────────────────────────────

describe('GET /api/admin/tag-groups', () => {
  it('returns 4 tag groups from seed migrations', async () => {
    const res = await request(app)
      .get('/api/admin/tag-groups')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(4);
    const names = res.body.data.map((g: { name: string }) => g.name);
    expect(names).toContain('fabric');
    expect(names).toContain('color');
  });

  it('includes tag_count for each group', async () => {
    const res = await request(app)
      .get('/api/admin/tag-groups')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const fabricGroup = res.body.data.find((g: { name: string }) => g.name === 'fabric');
    expect(fabricGroup.tag_count).toBeGreaterThanOrEqual(1);
  });
});

// ── GET /api/admin/settings ───────────────────────────────────────────────────

describe('Admin settings', () => {
  it('GET returns all settings as key-value map', async () => {
    const res = await request(app)
      .get('/api/admin/settings')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveProperty('exchange_window_days');
    expect(res.body.data).toHaveProperty('store_name');
  });

  it('PUT upserts a setting', async () => {
    const res = await request(app)
      .put('/api/admin/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ exchange_window_days: 14 });
    expect(res.status).toBe(200);
    expect(res.body.data.exchange_window_days).toBe(14);
  });

  it('PUT reverts to original value', async () => {
    await request(app)
      .put('/api/admin/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ exchange_window_days: 7 });
  });
});


// ── Promotions: banner slides and the announcement bar ───────────────────────

describe('Homepage promotions', () => {
  const day = 24 * 3600 * 1000;
  const iso = (ms: number) => new Date(Date.now() + ms).toISOString();
  const admin = () => ({ Authorization: `Bearer ${adminToken}` });

  beforeAll(async () => {
    await testPool.query(
      `INSERT INTO coupons (code, type, value, valid_until, is_active) VALUES
         ('PROMOLIVE', 'percentage', 10, NOW() + INTERVAL '2 days', TRUE),
         ('PROMOOVER', 'percentage', 10, NOW() - INTERVAL '1 day', TRUE),
         ('PROMOOFF',  'percentage', 10, NULL, FALSE)`,
    );
  });

  it('shows only the slides on schedule whose coupon still works, with the countdown end', async () => {
    const created = await request(app).post('/api/admin/homepage/blocks').set(admin()).send({
      type: 'banner', is_active: true,
      payload: {
        height: 'lg',
        slides: [
          { heading: 'Always on' },
          { heading: 'Not yet', starts_at: iso(day) },
          { heading: 'Ended', ends_at: iso(-day) },
          { heading: 'Live offer', coupon_code: 'promolive', show_countdown: true, ends_at: iso(5 * day) },
          { heading: 'Expired offer', coupon_code: 'PROMOOVER' },
          { heading: 'Switched-off offer', coupon_code: 'PROMOOFF' },
        ],
      },
    });
    expect(created.status).toBe(201);
    const pub = await request(app).get('/api/homepage/blocks');
    const block = pub.body.data.find((b: { id: string }) => b.id === created.body.data.id);
    const slides = block.payload.slides as Array<{ heading: string; coupon: { code: string } | null; countdown_until: string | null }>;
    expect(slides.map((s) => s.heading)).toEqual(['Always on', 'Live offer']);
    expect(slides[1].coupon?.code).toBe('PROMOLIVE');
    // The coupon runs out (2 days) before the slide's end date (5 days).
    const left = Date.parse(slides[1].countdown_until!) - Date.now();
    expect(left).toBeGreaterThan(1.9 * day);
    expect(left).toBeLessThan(2.1 * day);
    expect(slides[0].countdown_until).toBeNull();
    await request(app).delete(`/api/admin/homepage/blocks/${created.body.data.id}`).set(admin());
  });

  it('a banner saved before slides is one slide, and a banner with none showing is left out', async () => {
    const old = await request(app).post('/api/admin/homepage/blocks').set(admin())
      .send({ type: 'banner', is_active: true, payload: { heading: 'Old style', cta_href: '/shop' } });
    const none = await request(app).post('/api/admin/homepage/blocks').set(admin())
      .send({ type: 'banner', is_active: true, payload: { slides: [{ heading: 'Later', starts_at: iso(day) }] } });
    const pub = await request(app).get('/api/homepage/blocks');
    const oldPub = pub.body.data.find((b: { id: string }) => b.id === old.body.data.id);
    expect(oldPub.payload.slides).toHaveLength(1);
    expect(oldPub.payload.slides[0]).toMatchObject({ heading: 'Old style', cta_href: '/shop', coupon: null });
    expect(pub.body.data.some((b: { id: string }) => b.id === none.body.data.id)).toBe(false);
    for (const id of [old.body.data.id, none.body.data.id]) {
      await request(app).delete(`/api/admin/homepage/blocks/${id}`).set(admin());
    }
  });

  it('the announcement bar shows its live messages, and nothing when off', async () => {
    expect((await request(app).get('/api/homepage/announcement')).body.data).toBeNull();
    const bar = {
      enabled: true, rotate_seconds: 6, bg_color: '#1A6B6B',
      messages: [
        { id: 'a', text: 'Free shipping over ₹2,999' },
        { id: 'b', text: '10% off this weekend', coupon_code: 'PROMOLIVE', link: '/shop' },
        { id: 'c', text: 'Old sale', coupon_code: 'PROMOOVER' },
        { id: 'd', text: '   ' },
      ],
    };
    expect((await request(app).put('/api/admin/settings').set(admin()).send({ announcement_bar: bar })).status).toBe(200);
    const on = (await request(app).get('/api/homepage/announcement')).body.data;
    expect(on.rotate_seconds).toBe(6);
    expect(on.bg_color).toBe('#1A6B6B');
    expect(on.messages.map((m: { id: string }) => m.id)).toEqual(['a', 'b']);
    expect(on.messages[1].coupon.code).toBe('PROMOLIVE');
    expect(on.style).toEqual({ font: 'sans', size: 'medium', bold: true, italic: false, height: 'regular' }); // none saved

    await request(app).put('/api/admin/settings').set(admin())
      .send({ announcement_bar: { ...bar, style: { font: 'display', size: 'huge', bold: false, italic: true, height: 'tall' } } });
    expect((await request(app).get('/api/homepage/announcement')).body.data.style)
      .toEqual({ font: 'display', size: 'medium', bold: false, italic: true, height: 'tall' }); // an unknown size falls back

    await request(app).put('/api/admin/settings').set(admin()).send({ announcement_bar: { ...bar, enabled: false } });
    expect((await request(app).get('/api/homepage/announcement')).body.data).toBeNull();
  });

  it('saves a slide picture as a web address', async () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const res = await request(app).post('/api/admin/homepage/banner-image').set(admin())
      .attach('image', png, { filename: 'slide.png', contentType: 'image/png' });
    expect(res.status).toBe(201);
    expect(res.body.data.path).toMatch(/^\/uploads\/[0-9a-f-]+\.webp$/);
  });
});
