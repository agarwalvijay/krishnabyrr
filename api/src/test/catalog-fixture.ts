// Shared setup for the catalog tests: storefront (routes/products.test.ts) and
// admin product endpoints (routes/products.admin.test.ts). Rebuilds the test
// schema from scratch, seeds it, and adds a few known products.

import { Pool } from 'pg';
import jwt from 'jsonwebtoken';
import { dropAndRecreateSchema, runMigrations } from '../db/migrate';
import { runSeed } from '../db/seed';

export interface CatalogFixture {
  testPool: Pool;
  adminToken: string;
  activeSilkProductId: string;
  activeSilkProductSlug: string;
}

export function createCatalogPool(): Pool {
  return new Pool({
    host: process.env.DB_HOST ?? 'localhost',
    port: parseInt(process.env.DB_PORT ?? '5432', 10),
    user: process.env.DB_USER ?? 'vijayagarwal',
    password: process.env.DB_PASSWORD ?? undefined,
    database: 'krishnabyrr_test',
  });
}

export async function setupCatalogFixture(testPool: Pool): Promise<CatalogFixture> {
  await dropAndRecreateSchema(testPool);
  await runMigrations(testPool);
  await runSeed(testPool);

  // Activate two products for testing
  await testPool.query(
    `UPDATE products SET status = 'active' WHERE sku IN ('KB-MS-001', 'KB-CH-001')`
  );

  // Insert an OOS active product to test in_stock filter
  await testPool.query(
    `INSERT INTO products (name, slug, sku, mrp, gst_rate, stock_qty, status)
     VALUES ('Test Sold Out Fabric', 'test-sold-out-fabric', 'KB-TST-OOS', 999.00, 5.00, 0, 'active')`
  );

  // Get silk product info
  const { rows: [silk] } = await testPool.query(
    `SELECT id, slug FROM products WHERE sku = 'KB-MS-001'`
  );
  const activeSilkProductId: string = silk.id;
  const activeSilkProductSlug: string = silk.slug;

  // Assign KB-MS-001 to maheshwari-silk category
  const { rows: [maheshwariCat] } = await testPool.query(
    `SELECT id FROM categories WHERE slug = 'maheshwari-silk'`
  );
  await testPool.query(
    `INSERT INTO product_categories (product_id, category_id) VALUES ($1, $2)
     ON CONFLICT DO NOTHING`,
    [activeSilkProductId, maheshwariCat.id]
  );

  // Assign fabric tag to KB-MS-001
  const { rows: [fabricTag] } = await testPool.query(
    `SELECT id FROM tags WHERE group_name = 'fabric' AND value = 'Maheshwari Silk'`
  );
  await testPool.query(
    `INSERT INTO product_tags (product_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [activeSilkProductId, fabricTag.id]
  );

  // Create a test collection and add KB-MS-001 to it
  const { rows: [col] } = await testPool.query(
    `INSERT INTO collections (name, slug, is_active) VALUES ('Test Collection', 'test-collection', true)
     RETURNING id`
  );
  await testPool.query(
    `INSERT INTO collection_products (collection_id, product_id, display_order) VALUES ($1, $2, 0)`,
    [col.id, activeSilkProductId]
  );

  // Build admin JWT for super@krishnabyrr.com
  const { rows: [admin] } = await testPool.query(
    `SELECT id FROM admin_users WHERE email = 'super@krishnabyrr.com'`
  );
  const adminToken = jwt.sign(
    { id: admin.id, email: 'super@krishnabyrr.com', role: 'super_admin' },
    process.env.JWT_SECRET ?? 'test-secret-do-not-use-in-prod',
    { expiresIn: '1h' }
  );

  return { testPool, adminToken, activeSilkProductId, activeSilkProductSlug };
}
