// Admin product editing: drafts without a price, slugs made from names, and
// cloning a product with everything it has (photos included).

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
  test('copies everything into a new draft, photos as new files', async () => {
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
    made.push(...(await testPool.query('SELECT gcs_path FROM product_images WHERE product_id = $1', [copy.id]))
      .rows.flatMap((r) => [r.gcs_path, r.gcs_path.replace(/\.webp$/, '-tile.webp')]));

    expect(copy).toMatchObject({
      name: 'Editing Clone Source (copy)', slug: 'editing-clone-source-copy', status: 'draft', stock_qty: 0,
      mrp: '3850.00', sale_price: '3500.00', cost_price: '2000.00', gst_rate: '12.00', hsn_code: '5007',
      description: 'Woven in Maheshwar', care_instr: 'Dry clean', low_stock_threshold: 1, meta_title: 'Navy silk',
    });
    expect(copy.sku).not.toBe(src.sku);

    const detail = (await request(app).get(`/api/admin/products/${copy.id}`).set(auth())).body.data;
    expect(detail.categories.map((c: { id: string }) => c.id)).toEqual([cat.id]);
    expect(detail.tags.map((t: { id: string }) => t.id)).toEqual([tag.id]);
    expect(detail.images).toHaveLength(1);
    const copied = detail.images[0];
    expect(copied.gcs_path).not.toBe(photo);
    expect(copied).toMatchObject({ alt_text: 'front', is_primary: true });
    expect(fs.readFileSync(copied.gcs_path, 'utf8')).toBe('full');
    expect(fs.readFileSync(copied.gcs_path.replace(/\.webp$/, '-tile.webp'), 'utf8')).toBe('tile');

    // Removing the copy's photo leaves the original's file alone.
    await request(app).delete(`/api/admin/products/${copy.id}/images/${copied.id}`).set(auth());
    expect(fs.existsSync(photo)).toBe(true);
    expect(fs.existsSync(copied.gcs_path)).toBe(false);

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
