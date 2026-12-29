// Fabric guides ("Know your fabric"): the guides the migration brings over,
// the public list, and managing them in the admin.

import fs from 'fs';
import path from 'path';
import request from 'supertest';
import sharp from 'sharp';
import app from '../app';
import { closeRedis, getRedisClient } from '../redis';
import { createCatalogPool, setupCatalogFixture } from '../test/catalog-fixture';
import { FABRIC_GUIDES_CACHE_KEY } from './fabric-guides';

const testPool = createCatalogPool();
let adminToken: string;
const UPLOAD_DIR = path.resolve(__dirname, '../../uploads');
const made: string[] = [];

const auth = () => ({ Authorization: `Bearer ${adminToken}` });
const admin = '/api/admin/fabric-guides';

async function clearCache() {
  try { await (await getRedisClient()).del(FABRIC_GUIDES_CACHE_KEY); } catch { /* no Redis */ }
}

beforeAll(async () => {
  ({ adminToken } = await setupCatalogFixture(testPool));
  await clearCache();
}, 60_000);

afterAll(async () => {
  for (const f of made) fs.rmSync(f, { force: true });
  await clearCache();
  await testPool.end();
  await closeRedis();
});

describe('the guides brought over by the migration', () => {
  test('all 13 are live, in their old order, with their pictures and lists', async () => {
    const res = await request(app).get('/api/fabric-guides');
    expect(res.status).toBe(200);
    const guides = res.body.data as Array<Record<string, unknown>>;
    expect(guides).toHaveLength(13);
    expect(guides[0]).toMatchObject({
      slug: 'maheshwari-silk', name: 'Maheshwari Silk', image: '/fabrics/maheshwari-silk.jpg',
      origin: 'Maheshwar, Madhya Pradesh',
    });
    expect(guides[0].best_for).toEqual(['Festive daywear', 'Small celebrations', 'Elegant gifting']);
    expect(guides.map((g) => g.slug)).toContain('spun');
    expect(guides.find((g) => g.slug === 'spun')?.image).toBeNull();
    // The public list leaves out admin-only columns
    expect(guides[0]).not.toHaveProperty('id');
    expect(guides[0]).not.toHaveProperty('is_active');
  });
});

describe('managing guides', () => {
  test('needs a login', async () => {
    expect((await request(app).get(admin)).status).toBe(401);
    expect((await request(app).post(admin).send({ name: 'X' })).status).toBe(401);
  });

  test('the list shows the categories each guide appears on, with live product counts', async () => {
    const res = await request(app).get(admin).set(auth());
    expect(res.status).toBe(200);
    const mah = res.body.data.find((g: { slug: string }) => g.slug === 'maheshwari-silk');
    expect(mah.categories).toEqual([
      expect.objectContaining({ slug: 'maheshwari-silk', live_products: 1 }),
    ]);
    expect(mah).toHaveProperty('is_active', true);
  });

  test('create: the web address comes from the name; the new guide goes last and is public', async () => {
    const res = await request(app).post(admin).set(auth()).send({
      name: 'Bhagalpuri Tussar', tagline: '  Earthy and textured.  ',
      best_for: ['Day events', '  ', 'Gifting'], care: [], styling_notes: ['Wear with brass'],
    });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      slug: 'bhagalpuri-tussar', tagline: 'Earthy and textured.', best_for: ['Day events', 'Gifting'],
      is_active: true, display_order: 140,
    });
    const pub = await request(app).get('/api/fabric-guides');
    expect(pub.body.data.at(-1).slug).toBe('bhagalpuri-tussar');
  });

  test('rejects a missing name, a bad web address and one already used', async () => {
    const noName = await request(app).post(admin).set(auth()).send({ tagline: 'x' });
    expect(noName.status).toBe(422);
    expect(noName.body.error.fields[0].field).toBe('name');

    const badSlug = await request(app).post(admin).set(auth()).send({ name: 'Odd', slug: 'Not OK!' });
    expect(badSlug.status).toBe(422);
    expect(badSlug.body.error.fields[0].field).toBe('slug');

    const taken = await request(app).post(admin).set(auth()).send({ name: 'Banarasi again', slug: 'banarasi' });
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe('SLUG_TAKEN');
  });

  test('edit changes only what is sent; hiding takes a guide off the public list', async () => {
    const list = await request(app).get(admin).set(auth());
    const kota = list.body.data.find((g: { slug: string }) => g.slug === 'kota');

    const res = await request(app).put(`${admin}/${kota.id}`).set(auth())
      .send({ origin: 'Kota, Rajasthan (Kaithoon)', is_active: false });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ origin: 'Kota, Rajasthan (Kaithoon)', is_active: false, name: 'Kota' });
    expect(res.body.data.care.length).toBeGreaterThan(0);

    const pub = await request(app).get('/api/fabric-guides');
    expect(pub.body.data.map((g: { slug: string }) => g.slug)).not.toContain('kota');

    const renamed = await request(app).put(`${admin}/${kota.id}`).set(auth()).send({ slug: 'banarasi' });
    expect(renamed.status).toBe(409);
  });

  test('reorder sets the public order', async () => {
    const list = await request(app).get(admin).set(auth());
    const ids = (list.body.data as Array<{ id: string }>).map((g) => g.id).reverse();
    expect((await request(app).put(`${admin}/reorder`).set(auth()).send({ ids })).status).toBe(200);
    const after = await request(app).get(admin).set(auth());
    expect(after.body.data.map((g: { id: string }) => g.id)).toEqual(ids);
  });

  test('picture: upload makes a webp under /uploads; remove clears it', async () => {
    const list = await request(app).get(admin).set(auth());
    const spun = list.body.data.find((g: { slug: string }) => g.slug === 'spun');
    const png = await sharp({ create: { width: 30, height: 20, channels: 3, background: '#a33' } }).png().toBuffer();

    const up = await request(app).post(`${admin}/${spun.id}/image`).set(auth()).attach('image', png, 'spun.png');
    expect(up.status).toBe(200);
    expect(up.body.data.image).toMatch(/^\/uploads\/[0-9a-f-]+\.webp$/);
    const file = path.join(UPLOAD_DIR, path.basename(up.body.data.image));
    made.push(file);
    expect(fs.existsSync(file)).toBe(true);

    const off = await request(app).delete(`${admin}/${spun.id}/image`).set(auth());
    expect(off.status).toBe(200);
    expect(off.body.data.image).toBeNull();
  });

  test('delete removes the guide; an unknown id is a 404', async () => {
    const list = await request(app).get(admin).set(auth());
    const tussar = list.body.data.find((g: { slug: string }) => g.slug === 'bhagalpuri-tussar');
    expect((await request(app).delete(`${admin}/${tussar.id}`).set(auth())).status).toBe(200);
    expect((await request(app).get(`${admin}/${tussar.id}`).set(auth())).status).toBe(404);
    expect((await request(app).get(`${admin}/not-a-uuid`).set(auth())).status).toBe(404);
  });
});
