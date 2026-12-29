-- 029_draft_products_without_price.sql
-- A draft can be saved before it has a price, so photos can be uploaded first
-- (photos attach to a saved product). A product still cannot go live without
-- an MRP: the storefront, cart and checkout only ever see active products.

ALTER TABLE products ALTER COLUMN mrp DROP NOT NULL;

ALTER TABLE products DROP CONSTRAINT IF EXISTS products_active_needs_mrp;
ALTER TABLE products ADD CONSTRAINT products_active_needs_mrp
  CHECK (status <> 'active' OR mrp IS NOT NULL);
