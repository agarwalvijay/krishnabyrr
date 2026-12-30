-- 032: two new homepage section types, "Shop by fabric" and "Shop by occasion".
--   fabric_tiles:   { heading, subheading?, fabrics?: guide slugs (empty: all) }
--                   One tile per fabric guide whose category has live products.
--   occasion_tiles: { heading, subheading?, tiles: [{ tag_id, label?, image? }] }
--                   One tile per tag; tags with no live products are left out.
-- One of each is added, hidden, for the admin to turn on in Homepage.

ALTER TABLE homepage_blocks DROP CONSTRAINT IF EXISTS homepage_blocks_type_check;
ALTER TABLE homepage_blocks ADD CONSTRAINT homepage_blocks_type_check
  CHECK (type IN ('banner', 'product_section', 'fabric_tiles', 'occasion_tiles'));

INSERT INTO homepage_blocks (type, display_order, is_active, payload)
SELECT 'fabric_tiles', 3, FALSE, jsonb_build_object(
  'heading', 'Shop by fabric',
  'subheading', 'Every weave has its own character. Find the one that feels like you.',
  'fabrics', '[]'::jsonb)
WHERE NOT EXISTS (SELECT 1 FROM homepage_blocks WHERE type = 'fabric_tiles');

INSERT INTO homepage_blocks (type, display_order, is_active, payload)
SELECT 'occasion_tiles', 5, FALSE, jsonb_build_object(
  'heading', 'Shop by occasion',
  'subheading', 'From everyday ease to celebrations, dressed for the moment.',
  'tiles', COALESCE(
    (SELECT jsonb_agg(jsonb_build_object('tag_id', t.id) ORDER BY t.value)
       FROM tags t WHERE t.group_name = 'occasion'),
    '[]'::jsonb))
WHERE NOT EXISTS (SELECT 1 FROM homepage_blocks WHERE type = 'occasion_tiles');
