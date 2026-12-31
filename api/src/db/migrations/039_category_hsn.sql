-- A default HSN code for each category (usually the fabric). A product with
-- no HSN of its own takes it from its categories when they are saved.
ALTER TABLE categories ADD COLUMN IF NOT EXISTS hsn_code VARCHAR(8);

UPDATE categories SET hsn_code = '5007' WHERE name IN ('Semi Tussar', 'Maheshwari Silk') AND hsn_code IS NULL;
UPDATE categories SET hsn_code = '5111' WHERE name = 'Pashmina' AND hsn_code IS NULL;
UPDATE categories SET hsn_code = '5208' WHERE name = 'Spun' AND hsn_code IS NULL;
