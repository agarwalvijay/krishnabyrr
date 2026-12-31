-- One exchange and refund policy, said the same everywhere.
--
-- 1. The exchange window opens when an order ships and ends {days} + 7 days
--    later (7 for the parcel to arrive: "{days} days of delivery").
--    Orders not shipped get no window yet; shipped ones get the 7 days added.
-- 2. The saved exchange wording becomes the new policy (defects and wrong
--    items, with a Refunds section), but only where it is still the text
--    read on 31 Dec 2026, so a later edit in Settings is never overwritten.

UPDATE orders SET exchange_eligible_until = NULL
 WHERE fulfilled_at IS NULL AND exchange_eligible_until IS NOT NULL;

UPDATE orders SET exchange_eligible_until = fulfilled_at
         + make_interval(days => COALESCE((policy_snapshot->>'exchange_window_days')::int, 7) + 7)
 WHERE fulfilled_at IS NOT NULL AND exchange_eligible_until IS NOT NULL
   AND exchange_eligible_until < fulfilled_at
         + make_interval(days => COALESCE((policy_snapshot->>'exchange_window_days')::int, 7) + 7);

UPDATE settings SET value = to_jsonb($kb$At {store}, every piece is handcrafted with care. We want you to love what you receive. If an item reaches you with a manufacturing defect, or is not what you ordered, we will exchange it.

## What we exchange
- Items with a fabric or manufacturing defect.
- Items different from their description, or not the item you ordered.
- Ask within **{days} days** of delivery.
- The item must be unworn, unwashed and in its original condition, with all tags and the original packaging.

## What we do not exchange
- Items that have been worn, washed or altered.
- Items without their original tags or packaging.
- A change of mind, or a different size or colour.
- Custom or made-to-order pieces.

Items bought in a sale or with a coupon are exchanged on the same terms.

## How to start an exchange
You can start an exchange in either of two ways, within {days} days of delivery:
- **From your account:** go to **My Account → Orders → Request Exchange** on the order. Add a short note and photos of the problem.
- **On WhatsApp:** message us at {whatsapp} with your order number and photos of the item.

Our team will reach out within 24 hours to arrange the replacement.

## Shipping for exchanges
You send the item back to us at your own cost. We ship the replacement to you free of charge.

## Refunds
We offer **exchanges only**, not refunds, except in these cases, where we refund the full amount to your original payment method:
- We cancel your order before it ships, for example because a piece is no longer available.
- Your parcel is lost in transit.
- An exchange is approved but no replacement is available.

A refund reaches your account within 5–7 business days, depending on your bank. If a payment was only held on your card and never taken, the hold is released and nothing is charged.

For any questions, reach us on WhatsApp at {whatsapp}.$kb$::text), updated_at = NOW()
 WHERE key = 'exchange_policy' AND value #>> '{}' IN ($kb$At {store}, every piece is handcrafted with care. We want you to love what you receive, and we offer exchanges to make sure you do when the items have a manufacturers defect.

## What we accept for exchange
- Items exchanged within **{days} days** of delivery.
- Products must be unworn, unwashed, and in original condition with all tags attached.
- Exchange is for a different size or colour of the same product, or store credit.

## What we do not accept
- Items that have been worn, washed, or altered.
- Products purchased during a sale or with a discount coupon.
- Custom or made-to-order pieces.
- Items without original packaging or tags.

## How to start an exchange
You can start an exchange in either of two ways, within {days} days of delivery:
- **From your account:** go to **My Account → Orders → Request Exchange** on the order you want to exchange. Add a short note and photos if relevant.
- **On WhatsApp:** message us at {whatsapp} with your order number and photos of the item.

Our team will reach out within 24 hours to coordinate replacement.

## Shipping for exchanges
Return shipping charges are borne by the customer. We will ship the exchanged item to you free of charge.

For any questions, reach us on WhatsApp at {whatsapp}.$kb$);

UPDATE settings SET value = to_jsonb(to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')), updated_at = NOW()
 WHERE key = 'exchange_policy_updated_at'
   AND EXISTS (SELECT 1 FROM settings WHERE key = 'exchange_policy' AND value #>> '{}' = $kb$At {store}, every piece is handcrafted with care. We want you to love what you receive. If an item reaches you with a manufacturing defect, or is not what you ordered, we will exchange it.

## What we exchange
- Items with a fabric or manufacturing defect.
- Items different from their description, or not the item you ordered.
- Ask within **{days} days** of delivery.
- The item must be unworn, unwashed and in its original condition, with all tags and the original packaging.

## What we do not exchange
- Items that have been worn, washed or altered.
- Items without their original tags or packaging.
- A change of mind, or a different size or colour.
- Custom or made-to-order pieces.

Items bought in a sale or with a coupon are exchanged on the same terms.

## How to start an exchange
You can start an exchange in either of two ways, within {days} days of delivery:
- **From your account:** go to **My Account → Orders → Request Exchange** on the order. Add a short note and photos of the problem.
- **On WhatsApp:** message us at {whatsapp} with your order number and photos of the item.

Our team will reach out within 24 hours to arrange the replacement.

## Shipping for exchanges
You send the item back to us at your own cost. We ship the replacement to you free of charge.

## Refunds
We offer **exchanges only**, not refunds, except in these cases, where we refund the full amount to your original payment method:
- We cancel your order before it ships, for example because a piece is no longer available.
- Your parcel is lost in transit.
- An exchange is approved but no replacement is available.

A refund reaches your account within 5–7 business days, depending on your bank. If a payment was only held on your card and never taken, the hold is released and nothing is charged.

For any questions, reach us on WhatsApp at {whatsapp}.$kb$);

UPDATE settings SET value = to_jsonb($kb$I understand {store} offers **exchanges only**, for items with a defect, and no refunds for a change of mind.$kb$::text), updated_at = NOW()
 WHERE key = 'exchange_ack_text' AND value #>> '{}' = $kb$I understand {store} offers **exchanges only** — no cash refunds.$kb$;

UPDATE settings SET value = to_jsonb($kb$Exchanges for defects within {days} days of delivery. Read our [Exchange & Refund Policy](/pages/exchanges).$kb$::text), updated_at = NOW()
 WHERE key = 'exchange_product_line' AND value #>> '{}' = $kb$Exchange within {days} days of delivery. Please read our full [Exchange Policy](/pages/exchanges).$kb$;
