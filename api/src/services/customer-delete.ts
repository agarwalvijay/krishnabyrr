import type { PoolClient } from 'pg';

/**
 * Deletes a customer account. Call it inside a transaction.
 *
 * Orders, exchange requests and coupon redemptions are business records that
 * tax law makes us keep, so they stay and lose their link to the account (an
 * order then reads like a guest order). Addresses, wishlist, device tokens and
 * OTPs go with the customer row (ON DELETE CASCADE). Claim links for the
 * customer's phone and a newsletter signup with their email are removed too.
 *
 * Returns the deleted customer, or null when there is no such customer.
 */
export async function deleteCustomer(
  client: PoolClient,
  customerId: string,
): Promise<{ id: string; name: string | null; email: string | null } | null> {
  await client.query(
    `UPDATE orders SET customer_id = NULL, updated_at = NOW() WHERE customer_id = $1`, [customerId],
  );
  await client.query(`UPDATE exchange_requests SET customer_id = NULL WHERE customer_id = $1`, [customerId]);
  await client.query(`UPDATE coupon_redemptions SET customer_id = NULL WHERE customer_id = $1`, [customerId]);

  const { rows: [deleted] } = await client.query<{
    id: string; name: string | null; email: string | null; phone: string | null;
  }>(
    `DELETE FROM customers WHERE id = $1 RETURNING id, name, email, phone`, [customerId],
  );
  if (!deleted) return null;

  if (deleted.phone) {
    await client.query(`DELETE FROM account_claim_tokens WHERE phone = $1`, [deleted.phone]);
  }
  if (deleted.email) {
    await client.query(`DELETE FROM newsletter_subscribers WHERE LOWER(email) = LOWER($1)`, [deleted.email]);
  }
  return { id: deleted.id, name: deleted.name, email: deleted.email };
}
