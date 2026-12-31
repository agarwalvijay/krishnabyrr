-- 033_one_main_photo.sql
-- Photos uploaded while others were being deleted could end up all in
-- place 0 and none of them the main photo (KB-DAR-5056, 31 Dec 2026), so the
-- shop showed the product with no picture. The upload and delete routes now
-- take turns. This puts each product's photos back in a clean order 0, 1,
-- 2… (keeping their order) and makes the first the main photo where a
-- product has none.

WITH ordered AS (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY product_id ORDER BY display_order, created_at) - 1 AS n
  FROM product_images
)
UPDATE product_images pi SET display_order = o.n
FROM ordered o
WHERE o.id = pi.id AND pi.display_order <> o.n;

UPDATE product_images pi SET is_primary = true
WHERE pi.display_order = 0
  AND NOT EXISTS (SELECT 1 FROM product_images x WHERE x.product_id = pi.product_id AND x.is_primary);
