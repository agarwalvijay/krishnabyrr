-- 036_payment_reminder.sql
-- When the one WhatsApp reminder (kb_complete_order) was sent for an order
-- saved at checkout but not yet paid. Set once, so no order gets two.

ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_reminder_sent_at TIMESTAMPTZ;
