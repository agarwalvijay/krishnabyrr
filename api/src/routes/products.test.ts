// Storefront catalog: products, categories, collections, tags, homepage
// blocks and public settings. Admin product endpoints: products.admin.test.ts.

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

// ── Health ────────────────────────────────────────────────────────────────────
describe('GET /api/health', () => {
  test('returns 200 with db: true and redis: true', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.db).toBe(true);
    expect(res.body.redis).toBe(true);
  });
});

// ── Public products list ──────────────────────────────────────────────────────
describe('GET /api/products', () => {
  test('returns only active products (draft products excluded)', async () => {
    const res = await request(app).get('/api/products');
    expect(res.status).toBe(200);
    const slugs = res.body.data.map((p: { slug: string }) => p.slug);
    // KB-BN-001 is still draft — must not appear
    expect(slugs).not.toContain('banarasi-katan-teal-zari');
    // KB-MS-001 is active — must appear
    expect(slugs).toContain(activeSilkProductSlug);
    // meta pagination
    expect(res.body.meta).toHaveProperty('total');
    expect(res.body.meta).toHaveProperty('pages');
  });

  test('filters by category slug', async () => {
    const res = await request(app).get('/api/products?category=maheshwari-silk');
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
    const ids = res.body.data.map((p: { id: string }) => p.id);
    expect(ids).toContain(activeSilkProductId);
  });

  test('?in_stock=true excludes stock=0 products', async () => {
    const res = await request(app).get('/api/products?in_stock=true');
    expect(res.status).toBe(200);
    const slugs = res.body.data.map((p: { slug: string }) => p.slug);
    expect(slugs).not.toContain('test-sold-out-fabric');
    // active products with stock > 0 should be present
    expect(slugs).toContain(activeSilkProductSlug);
  });

  test('filters by price range (price_min + price_max)', async () => {
    // KB-MS-001 sale_price=6750 (outside), KB-CH-001 sale_price=2850 (inside)
    const res = await request(app).get('/api/products?price_min=1000&price_max=5000');
    expect(res.status).toBe(200);
    const slugs = res.body.data.map((p: { slug: string }) => p.slug);
    expect(slugs).toContain('chanderi-silk-cotton-blush-jaal');
    expect(slugs).not.toContain(activeSilkProductSlug);
  });

  test('full-text search ?q=silk returns matching active products', async () => {
    const res = await request(app).get('/api/products?q=silk');
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
    // At least one result should have "silk" in the name (case-insensitive)
    const hasMatch = res.body.data.some((p: { name: string }) =>
      p.name.toLowerCase().includes('silk')
    );
    expect(hasMatch).toBe(true);
  });
});

// ── Public product detail ─────────────────────────────────────────────────────
describe('GET /api/products/:slug', () => {
  test('returns full product with images array and grouped tags', async () => {
    const res = await request(app).get(`/api/products/${activeSilkProductSlug}`);
    expect(res.status).toBe(200);
    const product = res.body.data;
    expect(product.slug).toBe(activeSilkProductSlug);
    expect(Array.isArray(product.images)).toBe(true);
    expect(typeof product.tags).toBe('object');
    expect(Array.isArray(product.categories)).toBe(true);
    expect(Array.isArray(product.collections)).toBe(true);
    expect(Array.isArray(product.related_similar)).toBe(true);
    expect(Array.isArray(product.related_look)).toBe(true);
    // Sensitive admin fields must not leak
    expect(product.cost_price).toBeUndefined();
  });

  test('returns 404 for non-existent slug', async () => {
    const res = await request(app).get('/api/products/does-not-exist-xyz');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});

// ── Categories ────────────────────────────────────────────────────────────────
describe('GET /api/categories', () => {
  test('returns nested tree with parents and children', async () => {
    const res = await request(app).get('/api/categories');
    expect(res.status).toBe(200);
    const tree = res.body.data;
    expect(Array.isArray(tree)).toBe(true);
    // All parents should have a children array
    for (const parent of tree) {
      expect(Array.isArray(parent.children)).toBe(true);
      expect(parent.parent_id).toBeNull();
    }
    // Silks should have Maheshwari Silk and Banarasi as children
    const silks = tree.find((c: { slug: string }) => c.slug === 'silks');
    expect(silks).toBeDefined();
    const childSlugs = silks.children.map((c: { slug: string }) => c.slug);
    expect(childSlugs).toContain('maheshwari-silk');
    expect(childSlugs).toContain('banarasi');
  });
});

// ── Collections ───────────────────────────────────────────────────────────────
describe('GET /api/collections/:slug', () => {
  test('returns collection with active products', async () => {
    const res = await request(app).get('/api/collections/test-collection');
    expect(res.status).toBe(200);
    const col = res.body.data;
    expect(col.slug).toBe('test-collection');
    expect(Array.isArray(col.products)).toBe(true);
    expect(col.products.length).toBeGreaterThan(0);
    const ids = col.products.map((p: { id: string }) => p.id);
    expect(ids).toContain(activeSilkProductId);
  });
});

// ── Public products category parent-slug filter ───────────────────────────────
describe('GET /api/products?category=<parent-slug>', () => {
  test('filtering by parent category slug returns products in child categories', async () => {
    // KB-MS-001 is in maheshwari-silk, which is a child of silks
    const res = await request(app).get('/api/products?category=silks');
    expect(res.status).toBe(200);
    const ids = res.body.data.map((p: { id: string }) => p.id);
    expect(ids).toContain(activeSilkProductId);
  });

  test('filtering by child category slug still works as before', async () => {
    const res = await request(app).get('/api/products?category=maheshwari-silk');
    expect(res.status).toBe(200);
    const ids = res.body.data.map((p: { id: string }) => p.id);
    expect(ids).toContain(activeSilkProductId);
  });
});

// ── Settings ──────────────────────────────────────────────────────────────────
describe('GET /api/settings/public', () => {
  test('returns public settings without exposing cost_price or admin config', async () => {
    const res = await request(app).get('/api/settings/public');
    expect(res.status).toBe(200);
    const data = res.body.data;
    // Required public keys
    expect(data).toHaveProperty('store_name');
    expect(data).toHaveProperty('exchange_window_days');
    expect(data).toHaveProperty('zone_a_rate');
    expect(data).toHaveProperty('zone_b_rate');
    // These must NOT be present
    expect(data).not.toHaveProperty('cost_price');
    expect(data).not.toHaveProperty('db_password');
    expect(data).not.toHaveProperty('jwt_secret');
  });
});

// ── GET /api/homepage/blocks (public) ─────────────────────────────────────────

describe('GET /api/homepage/blocks', () => {
  it('returns active blocks from DB (starter banner)', async () => {
    const res = await request(app).get('/api/homepage/blocks');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    // Seed inserts one banner block
    expect(res.body.data.length).toBeGreaterThanOrEqual(1);
    expect(res.body.data[0].type).toBe('banner');
  });
});

// ── GET /api/tags (enriched shape) ────────────────────────────────────────────

describe('GET /api/tags — enriched shape', () => {
  it('returns groups with label, is_filter, and tags array', async () => {
    const res = await request(app).get('/api/tags');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveProperty('fabric');
    const fabric = res.body.data.fabric;
    expect(fabric).toHaveProperty('label');
    expect(fabric).toHaveProperty('is_filter');
    expect(Array.isArray(fabric.tags)).toBe(true);
    expect(fabric.tags.length).toBeGreaterThanOrEqual(1);
  });

  it('fabric label is "Fabric"', async () => {
    const res = await request(app).get('/api/tags');
    expect(res.body.data.fabric.label).toBe('Fabric');
  });
});
