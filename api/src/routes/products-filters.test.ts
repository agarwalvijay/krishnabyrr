// Storefront product list: several categories, collections and tags at once,
// as homepage sections use them. Within one kind any may match; across kinds
// all must.

import request from 'supertest';
import app from '../app';
import { closeRedis } from '../redis';
import { createCatalogPool, setupCatalogFixture } from '../test/catalog-fixture';

const db = createCatalogPool();
const ids: Record<string, string> = {};

async function product(key: string, opts: { cat?: string; col?: string; tags?: string[] }) {
  const { rows: [p] } = await db.query(
    `INSERT INTO products (name, slug, sku, mrp, status, stock_qty)
     VALUES ($1, $1, $1, 1000, 'active', 1) RETURNING id`, [`flt-${key}`]);
  ids[key] = p.id;
  if (opts.cat) await db.query('INSERT INTO product_categories (product_id, category_id) VALUES ($1, $2)', [p.id, ids[opts.cat]]);
  if (opts.col) await db.query('INSERT INTO collection_products (collection_id, product_id) VALUES ($1, $2)', [ids[opts.col], p.id]);
  for (const t of opts.tags ?? []) await db.query('INSERT INTO product_tags (product_id, tag_id) VALUES ($1, $2)', [p.id, ids[t]]);
}

const names = async (query: string) =>
  ((await request(app).get(`/api/products?${query}&limit=50`)).body.data as Array<{ name: string }>)
    .map((p) => p.name).filter((n) => n.startsWith('flt-')).sort();

beforeAll(async () => {
  await setupCatalogFixture(db);
  for (const [key, slug, parent] of [['suits', 'flt-suits', null], ['sarees', 'flt-sarees', null], ['silk-sarees', 'flt-silk-sarees', 'sarees'], ['kurtas', 'flt-kurtas', null]] as const) {
    const { rows: [c] } = await db.query(
      'INSERT INTO categories (name, slug, parent_id) VALUES ($1, $1, $2) RETURNING id', [slug, parent ? ids[parent] : null]);
    ids[key] = c.id;
  }
  for (const key of ['festive', 'wedding']) {
    const { rows: [c] } = await db.query(
      `INSERT INTO collections (name, slug, is_active) VALUES ($1, $1, true) RETURNING id`, [`flt-${key}`]);
    ids[key] = c.id;
  }
  // flt_colour is not a shop filter: sections can still use it.
  await db.query(`INSERT INTO tag_groups (name, label, is_filter) VALUES ('flt_fabric', 'Fabric', true), ('flt_colour', 'Colour', false)`);
  for (const [key, group, value] of [['silk', 'flt_fabric', 'Silk'], ['cotton', 'flt_fabric', 'Cotton'], ['red', 'flt_colour', 'Red']]) {
    const { rows: [t] } = await db.query(
      'INSERT INTO tags (group_name, value) VALUES ($1, $2) RETURNING id', [group, value]);
    ids[key] = t.id;
  }
  await product('suit-silk-red', { cat: 'suits', col: 'festive', tags: ['silk', 'red'] });
  await product('suit-cotton', { cat: 'suits', tags: ['cotton'] });
  await product('saree-silk', { cat: 'silk-sarees', col: 'wedding', tags: ['silk'] });
  await product('kurta-cotton-red', { cat: 'kurtas', col: 'festive', tags: ['cotton', 'red'] });
}, 60_000);

afterAll(async () => {
  await db.end();
  await closeRedis();
});

test('several categories match any of them, subcategories included', async () => {
  expect(await names('category=flt-suits,flt-sarees')).toEqual(['flt-saree-silk', 'flt-suit-cotton', 'flt-suit-silk-red']);
});

test('several collections match any of them', async () => {
  expect(await names('collection=flt-festive,flt-wedding')).toEqual(['flt-kurta-cotton-red', 'flt-saree-silk', 'flt-suit-silk-red']);
});

test('tags by id: any within a group, all across groups', async () => {
  expect(await names(`tags=${ids.silk},${ids.cotton}`)).toEqual(
    ['flt-kurta-cotton-red', 'flt-saree-silk', 'flt-suit-cotton', 'flt-suit-silk-red']);
  expect(await names(`tags=${ids.silk},${ids.red}`)).toEqual(['flt-suit-silk-red']);
});

test('kinds combine: categories AND tags', async () => {
  expect(await names(`category=flt-suits,flt-sarees&tags=${ids.silk}`)).toEqual(['flt-saree-silk', 'flt-suit-silk-red']);
});

test('a single category or collection still works as before', async () => {
  expect(await names('category=flt-kurtas')).toEqual(['flt-kurta-cotton-red']);
  expect(await names('collection=flt-wedding')).toEqual(['flt-saree-silk']);
});

test('unknown tag ids match nothing rather than everything', async () => {
  expect(await names('tags=00000000-0000-4000-8000-000000000000')).toEqual([]);
});
