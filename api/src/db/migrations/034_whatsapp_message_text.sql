-- 034_whatsapp_message_text.sql
-- Each WhatsApp message keeps the values filled into its template's body, so
-- the admin can show what the customer read. Link-button values (sign-in,
-- verify-phone and claim-order links) are never saved. Messages sent before
-- this keep only their template and order number.

ALTER TABLE whatsapp_notifications ADD COLUMN IF NOT EXISTS body_params JSONB;

CREATE INDEX IF NOT EXISTS whatsapp_notifications_created_idx ON whatsapp_notifications (created_at DESC);
CREATE INDEX IF NOT EXISTS whatsapp_notifications_order_idx
  ON whatsapp_notifications ((COALESCE(metadata->>'order_number', split_part(metadata->>'exchange_number', '-EX-', 1))));
