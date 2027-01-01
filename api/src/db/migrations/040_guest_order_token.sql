-- A guest order's private pass: the checkout browser gets it, and with it
-- opens the order's pages. Guests no longer need to give an email.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS guest_token VARCHAR(48);
