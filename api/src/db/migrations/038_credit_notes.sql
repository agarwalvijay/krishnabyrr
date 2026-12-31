-- 038_credit_notes.sql
-- Each refund is a credit note against the order's invoice: under GST, money
-- given back after a sale is documented with one, and it goes in GSTR-1.
-- Numbers run in the order refunds were made: CN-000001, CN-000002, …
-- Every way a refund is recorded gets one, from the column's default.

CREATE SEQUENCE IF NOT EXISTS credit_note_seq;

ALTER TABLE order_refunds ADD COLUMN IF NOT EXISTS credit_note_number VARCHAR(20);

-- Refunds made before this, numbered in date order.
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT id FROM order_refunds WHERE credit_note_number IS NULL ORDER BY created_at, id LOOP
    UPDATE order_refunds
       SET credit_note_number = 'CN-' || lpad(nextval('credit_note_seq')::text, 6, '0')
     WHERE id = r.id;
  END LOOP;
END $$;

ALTER TABLE order_refunds
  ALTER COLUMN credit_note_number SET DEFAULT ('CN-' || lpad(nextval('credit_note_seq')::text, 6, '0'));
ALTER TABLE order_refunds ALTER COLUMN credit_note_number SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS order_refunds_credit_note_idx ON order_refunds (credit_note_number);
CREATE INDEX IF NOT EXISTS order_refunds_created_idx ON order_refunds (created_at);
