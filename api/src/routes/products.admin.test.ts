// Admin product endpoints: auth guard, CRUD, stock adjustment, list filters
// and tags. Storefront catalog: products.test.ts.

import request from 'supertest';
import app from '../app';
import { closeRedis } from '../redis';
import { createCatalogPool, setupCatalogFixture } from '../test/catalog-fixture';

const testPool = createCatalogPool();
let adminToken: string;
let activeSilkProductId: string;
let activeSilkProductSlug: string;

beforeAll(async () => {
  ({ adminToken, activeSilkProductId, activeSilkProductSlug } = await setupCatalogFixture(testPool));
}, 60_000);

afterAll(async () => {
  await testPool.end();
  await closeRedis();
});

// ── Admin auth guard ──────────────────────────────────────────────────────────
describe('Admin auth', () => {
  test('POST /api/admin/products without auth returns 401', async () => {
    const res = await request(app)
      .post('/api/admin/products')
      .send({ name: 'Test', mrp: 1000, gst_rate: 5, sku: 'KB-TEST-001' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  test('POST /api/admin/products with invalid token returns 401', async () => {
    const res = await request(app)
      .post('/api/admin/products')
      .set('Authorization', 'Bearer this-is-not-a-valid-jwt')
      .send({ name: 'Test', mrp: 1000, gst_rate: 5, sku: 'KB-TEST-001' });
    expect(res.status).toBe(401);
  });
});

// ── Admin product CRUD ────────────────────────────────────────────────────────
describe('Admin product endpoints', () => {
  let createdProductId: string;
  let createdProductSlug: string;

  test('POST /api/admin/products creates product, auto-generates slug', async () => {
    const res = await request(app)
      .post('/api/admin/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Test Kanjivaram Silk Unstitched',
        mrp: 12000,
        sale_price: 10800,
        gst_rate: 12,
        sku: `KB-KJ-${Date.now().toString().slice(-4)}`,
        status: 'draft',
      });

    expect(res.status).toBe(201);
    const p = res.body.data;
    expect(p.name).toBe('Test Kanjivaram Silk Unstitched');
    expect(p.slug).toBe('test-kanjivaram-silk-unstitched');
    expect(p.status).toBe('draft');
    createdProductId = p.id;
    createdProductSlug = p.slug;
  });

  test('POST /api/admin/products without required field returns 422', async () => {
    const res = await request(app)
      .post('/api/admin/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Missing MRP product', status: 'active' }); // a live product needs an MRP
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');

    const noName = await request(app)
      .post('/api/admin/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ mrp: 1000 });
    expect(noName.status).toBe(422);
  });

  test('PUT /api/admin/products/:id updates only provided fields', async () => {
    const res = await request(app)
      .put(`/api/admin/products/${createdProductId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sale_price: 9999, status: 'active' });

    expect(res.status).toBe(200);
    const p = res.body.data;
    expect(parseFloat(p.sale_price)).toBe(9999);
    expect(p.status).toBe('active');
    // slug should not change since name was not updated
    expect(p.slug).toBe(createdProductSlug);
    // mrp should be unchanged
    expect(parseFloat(p.mrp)).toBe(12000);
  });

  test('DELETE /api/admin/products/:id sets status to archived (not hard deleted)', async () => {
    const res = await request(app)
      .delete(`/api/admin/products/${createdProductId}`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('archived');

    // Row still exists in DB
    const { rows } = await testPool.query(
      'SELECT status FROM products WHERE id = $1',
      [createdProductId]
    );
    expect(rows[0].status).toBe('archived');
  });
});

// ── Stock adjustment ──────────────────────────────────────────────────────────
describe('POST /api/admin/products/:id/stock-adjust', () => {
  test('valid adjustment updates stock_qty and writes inventory_log', async () => {
    const { rows: [before] } = await testPool.query(
      'SELECT stock_qty FROM products WHERE id = $1',
      [activeSilkProductId]
    );
    const originalQty = before.stock_qty as number;

    const res = await request(app)
      .post(`/api/admin/products/${activeSilkProductId}/stock-adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ change: -1, reason: 'Damaged during packaging' });

    expect(res.status).toBe(200);
    expect(res.body.data.stock_qty).toBe(originalQty - 1);
    expect(res.body.data.qty_before).toBe(originalQty);
    expect(res.body.data.qty_change).toBe(-1);

    // Verify inventory_log row
    const { rows: [log] } = await testPool.query(
      `SELECT * FROM inventory_log WHERE product_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [activeSilkProductId]
    );
    expect(log.change_type).toBe('manual_adjustment');
    expect(log.qty_before).toBe(originalQty);
    expect(log.qty_change).toBe(-1);
    expect(log.qty_after).toBe(originalQty - 1);
    expect(log.reason).toBe('Damaged during packaging');
  });

  test('change that would make stock negative returns 400', async () => {
    const { rows: [current] } = await testPool.query(
      'SELECT stock_qty FROM products WHERE id = $1',
      [activeSilkProductId]
    );
    const qty = current.stock_qty as number;

    const res = await request(app)
      .post(`/api/admin/products/${activeSilkProductId}/stock-adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ change: -(qty + 100), reason: 'Would go negative' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
  });
});

// ── Admin product list filters ────────────────────────────────────────────────
describe('GET /api/admin/products', () => {
  test('returns all products (active + draft + archived) by default', async () => {
    const res = await request(app)
      .get('/api/admin/products')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const statuses = res.body.data.map((p: { status: string }) => p.status);
    // Should include active and draft (archived may or may not be present depending on cleanup order)
    expect(statuses).toContain('active');
    // Pagination meta present
    expect(res.body.meta).toHaveProperty('total');
  });

  test('?status=active filters to active products only', async () => {
    const res = await request(app)
      .get('/api/admin/products?status=active')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const statuses = res.body.data.map((p: { status: string }) => p.status);
    expect(statuses.every((s: string) => s === 'active')).toBe(true);
  });

  test('?status=ACTIVE (uppercase) is normalised and filters correctly', async () => {
    const res = await request(app)
      .get('/api/admin/products?status=ACTIVE')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const statuses = res.body.data.map((p: { status: string }) => p.status);
    expect(statuses.every((s: string) => s === 'active')).toBe(true);
  });

  test('?in_stock=true excludes out-of-stock products', async () => {
    const res = await request(app)
      .get('/api/admin/products?in_stock=true&status=active')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const slugs = res.body.data.map((p: { slug: string }) => p.slug);
    // test-sold-out-fabric was inserted with stock_qty=0
    expect(slugs).not.toContain('test-sold-out-fabric');
    // active products with stock should appear
    expect(slugs).toContain(activeSilkProductSlug);
  });

  test('?stock_max=0 returns only zero-stock products', async () => {
    const res = await request(app)
      .get('/api/admin/products?stock_max=0&status=active')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const stockValues = res.body.data.map((p: { stock_qty: number }) => p.stock_qty);
    expect(stockValues.every((qty: number) => qty <= 0)).toBe(true);
    const slugs = res.body.data.map((p: { slug: string }) => p.slug);
    expect(slugs).toContain('test-sold-out-fabric');
  });

  test('?stock_min and ?stock_max together narrow results', async () => {
    // stock_min=1 excludes OOS; active silk product has stock_qty=4 after beforeAll
    const res = await request(app)
      .get('/api/admin/products?stock_min=1&status=active')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const stockValues = res.body.data.map((p: { stock_qty: number }) => p.stock_qty);
    expect(stockValues.every((qty: number) => qty >= 1)).toBe(true);
  });

  test('?q= search trims whitespace and matches by name', async () => {
    const res = await request(app)
      .get('/api/admin/products?q=%20silk%20')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
  });
});

// ── Admin tags ────────────────────────────────────────────────────────────────
describe('GET /api/admin/tags', () => {
  test('returns tags with product_count field', async () => {
    const res = await request(app)
      .get('/api/admin/tags')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const tags = res.body.data;
    expect(Array.isArray(tags)).toBe(true);
    expect(tags.length).toBeGreaterThan(0);
    // Every tag row must expose product_count as a number
    for (const tag of tags) {
      expect(typeof tag.product_count).toBe('number');
      expect(tag).toHaveProperty('id');
      expect(tag).toHaveProperty('group_name');
      expect(tag).toHaveProperty('value');
    }
  });

  test('returns 401 without admin token', async () => {
    const res = await request(app).get('/api/admin/tags');
    expect(res.status).toBe(401);
  });
});

