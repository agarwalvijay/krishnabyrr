-- 037_exchange_shipping.sql
-- An exchange now runs like an order once the replacement is ready to go:
--   requested → approved → received (the customer's parcel is back)
--             → shipped (replacement sent, with courier and tracking)
--             or refunded (no replacement available).
-- 'completed' and 'rejected' stay valid; exchanges marked completed before
-- this keep that status.

ALTER TABLE exchange_requests ADD COLUMN IF NOT EXISTS received_at       TIMESTAMPTZ;
ALTER TABLE exchange_requests ADD COLUMN IF NOT EXISTS shipped_at        TIMESTAMPTZ;
-- What was sent: [{ product_id, name, sku, quantity }], names kept as sent.
ALTER TABLE exchange_requests ADD COLUMN IF NOT EXISTS replacement_items JSONB;
ALTER TABLE exchange_requests ADD COLUMN IF NOT EXISTS courier_name      VARCHAR(100);
ALTER TABLE exchange_requests ADD COLUMN IF NOT EXISTS tracking_number   VARCHAR(100);
ALTER TABLE exchange_requests ADD COLUMN IF NOT EXISTS tracking_url      TEXT;
ALTER TABLE exchange_requests ADD COLUMN IF NOT EXISTS refund_amount     NUMERIC(10, 2);
