-- 031_low_stock_label_default.sql
-- A product's low_stock_threshold is when the shop shows "Only N left" (and
-- the dashboard counts it as low stock). Most pieces are one of a kind, so a
-- new product starts at 0, never: the label shows only on products given a
-- number, and only while "Only N left" labels are on (Settings > Store).
-- Existing products keep the number they have.

ALTER TABLE products ALTER COLUMN low_stock_threshold SET DEFAULT 0;
