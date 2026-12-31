// Admin product editing: drafts without a price, slugs made from names, and
// cloning a product with everything it has except its photos.

import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import request from 'supertest';
import app from '../app';
import { closeRedis } from '../redis';
import { toSlug } from '../utils/slug';
import { createCatalogPool, setupCatalogFixture } from '../test/catalog-fixture';

const testPool = createCatalogPool();
let adminToken: string;
const UPLOAD_DIR = path.resolve(__dirname, '../../uploads');
const made: string[] = [];        // files this suite creates

const auth = () => ({ Authorization: `Bearer ${adminToken}` });
const create = (body: Record<string, unknown>) =>
  request(app).post('/api/admin/products').set(auth()).send(body);

beforeAll(async () => {
  ({ adminToken } = await setupCatalogFixture(testPool));
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}, 60_000);

afterAll(async () => {
  for (const f of made) fs.rmSync(f, { force: true });
  await testPool.end();
  await closeRedis();
});

describe('toSlug', () => {
  test.each([
    ['Navy Blue Maheshwari Silk Suit', 'navy-blue-maheshwari-silk-suit'],
    ['  Chikankārī  Kurta!! ', 'chikankari-kurta'],
    ["Women's Silk & Cotton Dupatta", 'womens-silk-and-cotton-dupatta'],
    ['Sanganeri Pure Cotton, Unstiched Suit - Vegetable die handblock print',
      'sanganeri-pure-cotton-unstiched-suit-vegetable-die-handblock'],
    ['साड़ी', ''],
  ])('%s → %s', (name, slug) => {
    expect(toSlug(name)).toBe(slug);
    expect(toSlug(name).length).toBeLessThanOrEqual(60);
  });
});

describe('drafts without a price', () => {
  test('a draft can be created with only a name, and keeps every field sent', async () => {
    const res = await create({
      name: 'Editing Test Draft', short_desc: 'Short', description: 'Long text', care_instr: 'Dry clean',
      hsn_code: '5007', low_stock_threshold: 4, oos_behavior: 'hide', meta_title: 'MT', meta_desc: 'MD',
      video_url: 'https://youtube.com/watch?v=x', gst_rate: 5, stock_qty: 0,
    });
    expect(res.status).toBe(201);
    const p = res.body.data;
    expect(p.mrp).toBeNull();
    expect(p.slug).toBe('editing-test-draft');
    expect(p).toMatchObject({
      description: 'Long text', care_instr: 'Dry clean', hsn_code: '5007', low_stock_threshold: 4,
      oos_behavior: 'hide', meta_title: 'MT', meta_desc: 'MD', video_url: 'https://youtube.com/watch?v=x',
    });
  });

  test('a product cannot go live without an MRP, on create or update', async () => {
    const res = await create({ name: 'Editing Live No Price', status: 'active' });
    expect(res.status).toBe(422);

    const draft = await create({ name: 'Editing Publish Later' });
    const put = await request(app).put(`/api/admin/products/${draft.body.data.id}`).set(auth()).send({ status: 'active' });
    expect(put.status).toBe(422);
    expect(put.body.error.code).toBe('PRICE_REQUIRED');

    const ok = await request(app).put(`/api/admin/products/${draft.body.data.id}`).set(auth())
      .send({ mrp: 2500, status: 'active' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.status).toBe('active');
  });
});

describe('slugs', () => {
  test('an empty slug is made from the name, and duplicates get -2', async () => {
    const a = await create({ name: 'Editing Same Name', mrp: 1000 });
    const b = await create({ name: 'Editing Same Name', mrp: 1000, slug: '' });
    expect(a.body.data.slug).toBe('editing-same-name');
    expect(b.body.data.slug).toBe('editing-same-name-2');
  });

  test("a draft's slug follows its new name; a live product keeps its link", async () => {
    const draft = await create({ name: 'Editing Old Name' });
    const renamed = await request(app).put(`/api/admin/products/${draft.body.data.id}`).set(auth())
      .send({ name: 'Editing New Name', slug: '' });
    expect(renamed.body.data.slug).toBe('editing-new-name');

    const live = await create({ name: 'Editing Live Name', mrp: 1000, status: 'active' });
    const liveRenamed = await request(app).put(`/api/admin/products/${live.body.data.id}`).set(auth())
      .send({ name: 'Editing Live Renamed' });
    expect(liveRenamed.body.data.slug).toBe('editing-live-name');
  });

  test('a hand-typed slug is cleaned up', async () => {
    const res = await create({ name: 'Editing Custom', mrp: 1000, slug: 'my-custom-link' });
    const put = await request(app).put(`/api/admin/products/${res.body.data.id}`).set(auth())
      .send({ slug: 'Another  Link!!' });
    expect(put.body.data.slug).toBe('another-link');
  });
});

describe('POST /api/admin/products/:id/clone', () => {
  test('copies everything but the photos into a new draft', async () => {
    const src = (await create({
      name: 'Editing Clone Source', mrp: 3850, sale_price: 3500, cost_price: 2000, gst_rate: 12,
      hsn_code: '5007', description: 'Woven in Maheshwar', care_instr: 'Dry clean',
      stock_qty: 3, low_stock_threshold: 1, meta_title: 'Navy silk', status: 'active',
    })).body.data;

    const { rows: [cat] } = await testPool.query('SELECT id FROM categories LIMIT 1');
    const { rows: [tag] } = await testPool.query('SELECT id FROM tags LIMIT 1');
    await request(app).put(`/api/admin/products/${src.id}/categories`).set(auth()).send({ category_ids: [cat.id] });
    await request(app).put(`/api/admin/products/${src.id}/tags`).set(auth()).send({ tag_ids: [tag.id] });

    const photo = path.join(UPLOAD_DIR, `${randomUUID()}.webp`);
    fs.writeFileSync(photo, 'full');
    fs.writeFileSync(photo.replace(/\.webp$/, '-tile.webp'), 'tile');
    made.push(photo, photo.replace(/\.webp$/, '-tile.webp'));
    await testPool.query(
      `INSERT INTO product_images (product_id, gcs_path, alt_text, display_order, is_primary)
       VALUES ($1, $2, 'front', 0, true)`, [src.id, photo]);

    const res = await request(app).post(`/api/admin/products/${src.id}/clone`).set(auth());
    expect(res.status).toBe(201);
    const copy = res.body.data;

    expect(copy).toMatchObject({
      name: 'Editing Clone Source (copy)', slug: 'editing-clone-source-copy', status: 'draft', stock_qty: 0,
      mrp: '3850.00', sale_price: '3500.00', cost_price: '2000.00', gst_rate: '12.00', hsn_code: '5007',
      description: 'Woven in Maheshwar', care_instr: 'Dry clean', low_stock_threshold: 1, meta_title: 'Navy silk',
    });
    expect(copy.sku).not.toBe(src.sku);

    const detail = (await request(app).get(`/api/admin/products/${copy.id}`).set(auth())).body.data;
    expect(detail.categories.map((c: { id: string }) => c.id)).toEqual([cat.id]);
    expect(detail.tags.map((t: { id: string }) => t.id)).toEqual([tag.id]);
    expect(detail.images).toHaveLength(0);
    // The original keeps its photo.
    const original = (await request(app).get(`/api/admin/products/${src.id}`).set(auth())).body.data;
    expect(original.images).toHaveLength(1);
    expect(fs.existsSync(photo)).toBe(true);

    // Renamed, the draft's slug follows the new name.
    const renamed = await request(app).put(`/api/admin/products/${copy.id}`).set(auth())
      .send({ name: 'Magenta Maheshwari Silk Suit', slug: '' });
    expect(renamed.body.data.slug).toBe('magenta-maheshwari-silk-suit');
  });

  test('404 for an unknown product', async () => {
    const res = await request(app).post(`/api/admin/products/${randomUUID()}/clone`).set(auth());
    expect(res.status).toBe(404);
  });
});

describe('product list: what still needs attention', () => {
  test('missing=photos,price,category finds products without them, and meta counts them', async () => {
    const bare = (await create({ name: 'Attention Bare Draft' })).body.data;
    const { rows: [cat] } = await testPool.query(
      "INSERT INTO categories (name, slug) VALUES ('Attention Cat', 'attention-cat') RETURNING id");
    const priced = (await create({ name: 'Attention Priced', mrp: 1000, category_ids: [cat.id] })).body.data;
    await testPool.query('INSERT INTO product_categories (product_id, category_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [priced.id, cat.id]);

    const list = async (q: string) => (await request(app).get(`/api/admin/products?limit=100&${q}`).set(auth())).body;
    const ids = (body: { data: Array<{ id: string }> }) => body.data.map((p) => p.id);

    const noPrice = await list('missing=price');
    expect(ids(noPrice)).toContain(bare.id);
    expect(ids(noPrice)).not.toContain(priced.id);
    expect(ids(await list('missing=category'))).not.toContain(priced.id);
    expect(ids(await list('missing=photos,price,category'))).toContain(bare.id);
    expect(noPrice.meta.attention.price).toBeGreaterThanOrEqual(1);
    expect(Object.keys(noPrice.meta.attention).sort()).toEqual(['category', 'hsn', 'photos', 'price']);
  });

  test('category includes its subcategories', async () => {
    const { rows: [parent] } = await testPool.query(
      "INSERT INTO categories (name, slug) VALUES ('Att Parent', 'att-parent') RETURNING id");
    const { rows: [child] } = await testPool.query(
      "INSERT INTO categories (name, slug, parent_id) VALUES ('Att Child', 'att-child', $1) RETURNING id", [parent.id]);
    const p = (await create({ name: 'Attention In Child', mrp: 500 })).body.data;
    await testPool.query('INSERT INTO product_categories (product_id, category_id) VALUES ($1, $2)', [p.id, child.id]);
    const res = await request(app).get('/api/admin/products?category=att-parent').set(auth());
    expect(res.body.data.map((x: { id: string }) => x.id)).toContain(p.id);
  });
});

describe('POST /api/admin/products/bulk-status', () => {
  test('changes what it can and lists the products without a price it skipped', async () => {
    const a = (await create({ name: 'Bulk Priced', mrp: 900, hsn_code: '5007' })).body.data;
    const b = (await create({ name: 'Bulk No Price' })).body.data;
    const res = await request(app).post('/api/admin/products/bulk-status').set(auth())
      .send({ ids: [a.id, b.id], status: 'active' });
    expect(res.status).toBe(200);
    expect(res.body.data.updated).toEqual([a.id]);
    expect(res.body.data.skipped).toEqual([{ id: b.id, name: 'Bulk No Price', reason: 'No price yet' }]);
    const { rows } = await testPool.query('SELECT id, status FROM products WHERE id = ANY($1::uuid[])', [[a.id, b.id]]);
    expect(Object.fromEntries(rows.map((r) => [r.id, r.status]))).toEqual({ [a.id]: 'active', [b.id]: 'draft' });
  });

  test('rejects a bad status or ids, and needs a login', async () => {
    const a = (await create({ name: 'Bulk Bad' })).body.data;
    expect((await request(app).post('/api/admin/products/bulk-status').set(auth()).send({ ids: [a.id], status: 'gone' })).status).toBe(422);
    expect((await request(app).post('/api/admin/products/bulk-status').set(auth()).send({ ids: ['x'], status: 'draft' })).status).toBe(422);
    expect((await request(app).post('/api/admin/products/bulk-status').send({ ids: [a.id], status: 'draft' })).status).toBe(401);
  });
});

describe('PATCH /api/admin/products/:id/images/:imageId', () => {
  test("sets and clears a photo's alt text, only on that product", async () => {
    const p = (await create({ name: 'Alt Text Product' })).body.data;
    const other = (await create({ name: 'Alt Text Other' })).body.data;
    const { rows: [img] } = await testPool.query(
      "INSERT INTO product_images (product_id, gcs_path, display_order, is_primary) VALUES ($1, '/x/alt.webp', 0, true) RETURNING id", [p.id]);
    const url = `/api/admin/products/${p.id}/images/${img.id}`;
    const set = await request(app).patch(url).set(auth()).send({ alt_text: '  Navy silk suit, folded  ' });
    expect(set.status).toBe(200);
    expect(set.body.data.alt_text).toBe('Navy silk suit, folded');
    expect((await request(app).patch(url).set(auth()).send({ alt_text: '' })).body.data.alt_text).toBeNull();
    expect((await request(app).patch(`/api/admin/products/${other.id}/images/${img.id}`).set(auth()).send({ alt_text: 'x' })).status).toBe(404);
  });
});

describe('main photo while photos are added and removed at once', () => {
  const photo = () => import('sharp').then(({ default: sharp }) =>
    sharp({ create: { width: 64, height: 80, channels: 3, background: '#7a5' } }).jpeg().toBuffer());
  const upload = (id: string, buf: Buffer) => request(app).post(`/api/admin/products/${id}/images`).set(auth())
    .field('brand_stamp', 'false').attach('image', buf, 'p.jpg');
  const photos = async (id: string) => (await testPool.query<{ id: string; display_order: number; is_primary: boolean; gcs_path: string }>(
    'SELECT id, display_order, is_primary, gcs_path FROM product_images WHERE product_id = $1 ORDER BY display_order', [id])).rows;

  test('replacing every photo at once leaves one main photo and a clean order', async () => {
    const p = (await create({ name: 'Main Photo Race' })).body.data;
    const buf = await photo();
    for (let i = 0; i < 3; i++) expect((await upload(p.id, buf)).status).toBe(201);
    const old = await photos(p.id);
    // Delete the old photos and upload four new ones, all at the same time.
    const res = await Promise.all([
      ...old.map((o) => request(app).delete(`/api/admin/products/${p.id}/images/${o.id}`).set(auth())),
      ...[0, 1, 2, 3].map(() => upload(p.id, buf)),
    ]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 200, 200, 201, 201, 201, 201]);
    const now = await photos(p.id);
    made.push(...now.map((x) => x.gcs_path));
    expect(now).toHaveLength(4);
    expect(now.filter((x) => x.is_primary)).toHaveLength(1);
    expect(new Set(now.map((x) => x.display_order)).size).toBe(4);
  }, 60_000);

  test('deleting any photo keeps a main photo', async () => {
    const p = (await create({ name: 'Main Photo Delete' })).body.data;
    const buf = await photo();
    for (let i = 0; i < 2; i++) expect((await upload(p.id, buf)).status).toBe(201);
    const [main, second] = await photos(p.id);
    made.push(main.gcs_path, second.gcs_path);
    expect(main.is_primary).toBe(true);
    await request(app).delete(`/api/admin/products/${p.id}/images/${main.id}`).set(auth()).expect(200);
    expect((await photos(p.id))[0]).toMatchObject({ id: second.id, is_primary: true });
  }, 60_000);
});

describe('"Only N left" labels', () => {
  test('a new product starts with a low stock threshold of 0 (never shows the label)', async () => {
    const res = await create({ name: 'Threshold Default Draft' });
    expect(res.status).toBe(201);
    expect(res.body.data.low_stock_threshold).toBe(0);
  });

  test('the on/off setting is public, and products carry their own threshold', async () => {
    await request(app).put('/api/admin/settings').set(auth()).send({ low_stock_labels: true });
    const pub = await request(app).get('/api/settings/public');
    expect(pub.body.data.low_stock_labels).toBe(true);
    await request(app).put('/api/admin/settings').set(auth()).send({ low_stock_labels: false });
    expect((await request(app).get('/api/settings/public')).body.data.low_stock_labels).toBe(false);

    const list = await request(app).get('/api/products?limit=1');
    expect(list.body.data[0]).toHaveProperty('low_stock_threshold');
  });
});

describe('HSN codes from categories', () => {
  const cat = async (name: string, hsn_code?: string, parent_id?: string) =>
    (await request(app).post('/api/admin/categories').set(auth()).send({ name, hsn_code, parent_id })).body.data;
  const setCats = (id: string, ids: string[]) =>
    request(app).put(`/api/admin/products/${id}/categories`).set(auth()).send({ category_ids: ids });
  const hsnOf = async (id: string) =>
    (await testPool.query('SELECT hsn_code FROM products WHERE id = $1', [id])).rows[0].hsn_code;

  test('a category takes an HSN code of 4 to 8 digits, or none', async () => {
    expect((await request(app).post('/api/admin/categories').set(auth()).send({ name: 'HSN Bad', hsn_code: '50A7' })).status).toBe(422);
    const c = await cat('HSN Ok', '5007');
    expect(c.hsn_code).toBe('5007');
    const cleared = await request(app).put(`/api/admin/categories/${c.id}`).set(auth()).send({ hsn_code: '' });
    expect(cleared.body.data.hsn_code).toBeNull();
  });

  test("a product with no code takes its category's; its own code stays", async () => {
    const silk = await cat('HSN Silk', '5007');
    const plain = await cat('HSN Plain');
    const p = (await create({ name: 'HSN Takes Category' })).body.data;
    const res = await setCats(p.id, [plain.id, silk.id]);
    expect(res.body.data.hsn_code).toBe('5007');
    expect(await hsnOf(p.id)).toBe('5007');

    const own = (await create({ name: 'HSN Own Code', hsn_code: '5208' })).body.data;
    await setCats(own.id, [silk.id]);
    expect(await hsnOf(own.id)).toBe('5208');
  });

  test("a subcategory's own code comes first, then its parent's", async () => {
    const top = await cat('HSN Wool Top', '5112');
    const sub = await cat('HSN Pashmina Sub', '5111', top.id);
    const bare = await cat('HSN Bare Sub', undefined, top.id);
    const a = (await create({ name: 'HSN Sub First' })).body.data;
    await setCats(a.id, [top.id, sub.id]);
    expect(await hsnOf(a.id)).toBe('5111');
    const b = (await create({ name: 'HSN From Parent' })).body.data;
    await setCats(b.id, [bare.id]);
    expect(await hsnOf(b.id)).toBe('5112');
  });

  test('going live needs an HSN code; the category gives one if it can', async () => {
    const silk = await cat('HSN Live Silk', '5007');
    const fromCat = (await create({ name: 'HSN Live From Cat', mrp: 900 })).body.data;
    await testPool.query('INSERT INTO product_categories (product_id, category_id) VALUES ($1, $2)', [fromCat.id, silk.id]);
    const none = (await create({ name: 'HSN Live None', mrp: 900 })).body.data;
    const res = await request(app).post('/api/admin/products/bulk-status').set(auth())
      .send({ ids: [fromCat.id, none.id], status: 'active' });
    expect(res.body.data.updated).toEqual([fromCat.id]);
    expect(res.body.data.skipped).toEqual([{ id: none.id, name: 'HSN Live None', reason: 'No HSN code' }]);
    expect(await hsnOf(fromCat.id)).toBe('5007');

    const list = await request(app).get('/api/admin/products?missing=hsn&limit=100').set(auth());
    expect(list.body.data.map((p: { id: string }) => p.id)).toContain(none.id);
    expect(list.body.meta.attention.hsn).toBeGreaterThan(0);
  });
});
