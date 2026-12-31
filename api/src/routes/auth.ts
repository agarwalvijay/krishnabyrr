import { Router, type Response } from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import pool from '../db/client';
import { requireCustomerAuth } from '../middleware/auth';
import { loginThrottle, TOO_MANY_LOGIN_ATTEMPTS } from '../services/rate-limit';
import { createVerificationToken, createLoginToken, verifyToken, peekToken, type TokenPurpose } from '../services/otp';
import { sendVerificationLink, sendLoginLink, sendPasswordChanged } from '../services/whatsapp';
import { createPairing, markApproved, markDeclined, pollSession } from '../services/magic-session';
import { lookupClaimToken, markClaimTokenUsed } from '../services/claim-token';

const router = Router();

const JWT_SECRET  = () => {
  const s = process.env.JWT_SECRET;
  if (!s) throw new Error('JWT_SECRET environment variable is not set');
  return s;
};
const JWT_EXPIRES = '30d';
const BCRYPT_ROUNDS = 12;

// ── Helpers ───────────────────────────────────────────────────────────────────

function isEmail(val: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val);
}

/** Strip non-digits and keep last 10 — our canonical phone format */
function cleanPhone(raw: string): string {
  return raw.replace(/\D/g, '').slice(-10);
}

/** "priya@gmail.com" → "p•••@gmail.com" */
function maskEmail(email: string | null): string | null {
  if (!email) return null;
  const [user, domain] = email.split('@');
  return `${user.slice(0, 1)}•••@${domain}`;
}

/** Postgres unique_violation: here, another account already verified this phone. */
function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string })?.code === '23505';
}

const PHONE_TAKEN = {
  error: {
    message: 'This number is already verified on another account. Sign in with a WhatsApp link to use that account.',
    code:    'PHONE_TAKEN',
  },
};

const TOKEN_MESSAGES: Record<TokenPurpose, Record<string, string>> = {
  login: {
    INVALID:      'This login link is invalid.',
    EXPIRED:      'This login link has expired. Please request a new one.',
    ALREADY_USED: 'This link has already been used. Please request a new one.',
  },
  verify: {
    INVALID:      'This verification link is invalid.',
    EXPIRED:      'This verification link has expired. Please request a new one.',
    ALREADY_USED: 'This link has already been used.',
  },
};

/** Answers 422 for a bad magic-link token; rethrows anything else. */
function tokenError(res: Response, err: unknown, purpose: TokenPurpose): void {
  const code = (err as Error).message;
  const message = TOKEN_MESSAGES[purpose][code];
  if (!message) throw err;
  res.status(422).json({ error: { message, code } });
}

/*
 * Phone ownership rule: a number belongs to an account only once that account
 * has verified it. An unverified number is just what someone typed, so several
 * accounts may list it, and none of them can sign in with it, receive WhatsApp
 * links for it or claim orders placed with it. Every WhatsApp link names the
 * one account it was issued for.
 */

/**
 * Attaches guest orders placed with this phone number to the customer and
 * bumps their counters. Call it ONLY after the customer has proved they own
 * the phone (WhatsApp login link, verification link or claim link): those are
 * the only proofs of identity we have. Email addresses are never verified, so
 * matching guest orders by email would hand a stranger's order history,
 * addresses and phone number to whoever registers with that email first.
 */
async function linkGuestOrdersByPhone(customerId: string, phone: string): Promise<number> {
  const { rows: linked } = await pool.query<{ total: string }>(
    `UPDATE orders SET customer_id = $1, updated_at = NOW()
      WHERE customer_id IS NULL
        AND (guest_phone = $2 OR shipping_address->>'phone' = $2)
      RETURNING total::text`,
    [customerId, phone],
  );
  if (linked.length > 0) {
    const sum = linked.reduce((s, r) => s + parseFloat(r.total), 0);
    await pool.query(
      `UPDATE customers
          SET total_orders   = total_orders + $1,
              lifetime_value = lifetime_value + $2,
              updated_at     = NOW()
        WHERE id = $3`,
      [linked.length, sum, customerId],
    );
  }
  return linked.length;
}

// ── POST /api/auth/register ───────────────────────────────────────────────────

router.post('/register', async (req, res, next) => {
  try {
    const { email, password, name, phone } = req.body as {
      email?:    string;
      password?: string;
      name?:     string;
      phone?:    string;
    };

    if (!name?.trim()) {
      res.status(400).json({ error: { message: 'Name is required', code: 'VALIDATION_ERROR' } });
      return;
    }
    if (!email && !phone) {
      res.status(400).json({ error: { message: 'Phone number or email is required', code: 'VALIDATION_ERROR' } });
      return;
    }
    // Password is optional. When omitted, the account is WhatsApp-only and can
    // set a password later from the profile page. When provided, enforce the
    // min length.
    if (password && password.length < 8) {
      res.status(400).json({ error: { message: 'Password must be at least 8 characters', code: 'VALIDATION_ERROR' } });
      return;
    }

    const normalEmail  = email ? email.toLowerCase().trim() : null;
    const normalPhone  = phone ? cleanPhone(phone) : null;

    if (normalEmail && !isEmail(normalEmail)) {
      res.status(400).json({ error: { message: 'Invalid email address', code: 'VALIDATION_ERROR' } });
      return;
    }
    if (normalPhone && normalPhone.length !== 10) {
      res.status(400).json({ error: { message: 'Enter a valid 10-digit mobile number', code: 'VALIDATION_ERROR' } });
      return;
    }

    // Uniqueness checks
    if (normalEmail) {
      const { rowCount } = await pool.query('SELECT id FROM customers WHERE email = $1', [normalEmail]);
      if (rowCount && rowCount > 0) {
        res.status(409).json({ error: { message: 'Email already registered', code: 'EMAIL_TAKEN' } });
        return;
      }
    }
    if (normalPhone) {
      // Only a verified owner blocks the number. An unverified listing does
      // not: otherwise anyone could lock a stranger out by registering first.
      const { rowCount } = await pool.query(
        'SELECT id FROM customers WHERE phone = $1 AND phone_verified', [normalPhone]);
      if (rowCount && rowCount > 0) {
        res.status(409).json(PHONE_TAKEN);
        return;
      }
    }

    const password_hash = password ? await bcrypt.hash(password, BCRYPT_ROUNDS) : null;

    const { rows: [customer] } = await pool.query<{
      id: string; email: string | null; name: string; phone: string | null;
    }>(
      `INSERT INTO customers (email, name, password_hash, phone)
       VALUES ($1, $2, $3, $4)
       RETURNING id, email, name, phone`,
      [normalEmail, name.trim(), password_hash, normalPhone],
    );

    // Guest orders are NOT linked here by email: emails are unverified, so that
    // would expose someone else's orders. They are linked by phone once the
    // customer verifies it (see linkGuestOrdersByPhone).

    const token = jwt.sign(
      { id: customer.id, email: customer.email, name: customer.name, phone: customer.phone, sub: 'customer' },
      JWT_SECRET(),
      { expiresIn: JWT_EXPIRES },
    );

    // Send phone verification magic link + pair the laptop's session for live update.
    // The pairing happens synchronously so we can return the session_id; the WhatsApp
    // send itself is fire-and-forget.
    let verifySessionId: string | null = null;
    if (normalPhone) {
      try {
        const verifyTok = await createVerificationToken(normalPhone, customer.id);
        verifySessionId = await createPairing(verifyTok, 'verify');
        sendVerificationLink(normalPhone, name.trim(), verifyTok); // fire-and-forget
      } catch {
        // Never block registration on verification-link issues
      }
    }

    res.status(201).json({ data: { token, customer, verify_session_id: verifySessionId } });
  } catch (err) {
    next(err);
  }
});

// ── POST /api/auth/login ──────────────────────────────────────────────────────
// Accepts { identifier, password } where identifier is an email or phone number.

router.post('/login', async (req, res, next) => {
  try {
    const { identifier, password } = req.body as { identifier?: string; password?: string };

    if (!identifier || !password) {
      res.status(401).json({ error: { message: 'Invalid credentials', code: 'INVALID_CREDENTIALS' } });
      return;
    }

    // Detect whether identifier is email or phone
    const trimmed    = identifier.trim();
    const byEmail    = isEmail(trimmed);
    const lookupVal  = byEmail ? trimmed.toLowerCase() : cleanPhone(trimmed);

    const throttle = await loginThrottle('customer', lookupVal, req);
    if (throttle.blocked) {
      res.status(429).json(TOO_MANY_LOGIN_ATTEMPTS);
      return;
    }

    // An email names one account. An unverified phone may be listed on several
    // accounts, so the password decides which one (the verified owner first).
    const { rows: candidates } = await pool.query<{
      id: string; email: string | null; name: string; phone: string | null; password_hash: string | null; is_suspended: boolean;
    }>(
      byEmail
        ? 'SELECT id, email, name, phone, password_hash, is_suspended FROM customers WHERE email = $1'
        : `SELECT id, email, name, phone, password_hash, is_suspended FROM customers
            WHERE phone = $1 AND password_hash IS NOT NULL
            ORDER BY phone_verified DESC, created_at
            LIMIT 5`,
      [lookupVal],
    );

    // Always run bcrypt at least once, so a missing account takes as long as a wrong password
    const DUMMY_HASH = '$2b$12$invalidhashfortimingprotection00000000000000000000000';
    let customer: (typeof candidates)[number] | undefined;
    for (const c of candidates.length ? candidates : [undefined]) {
      const match = await bcrypt.compare(password, c?.password_hash ?? DUMMY_HASH);
      if (match && c?.password_hash) { customer = c; break; }
    }

    if (!customer) {
      await throttle.fail();
      res.status(401).json({ error: { message: 'Invalid credentials', code: 'INVALID_CREDENTIALS' } });
      return;
    }
    await throttle.succeed();
    if (customer.is_suspended) {
      res.status(403).json({ error: { message: 'This account has been suspended. Please contact us on WhatsApp.', code: 'ACCOUNT_SUSPENDED' } });
      return;
    }

    const token = jwt.sign(
      { id: customer.id, email: customer.email, name: customer.name, phone: customer.phone, sub: 'customer' },
      JWT_SECRET(),
      { expiresIn: JWT_EXPIRES },
    );

    res.json({ data: { token, customer: { id: customer.id, email: customer.email, name: customer.name, phone: customer.phone } } });
  } catch (err) {
    next(err);
  }
});

// ── GET /api/auth/me ──────────────────────────────────────────────────────────

router.get('/me', requireCustomerAuth, async (req, res, next) => {
  try {
    // Compute total_orders + lifetime_value live from the orders table rather
    // than trusting the denormalised counter on customers. Otherwise orders
    // linked AFTER registration (via auto-link or /link-order) wouldn't be
    // reflected in the dashboard count.
    const { rows: [customer] } = await pool.query<{
      id: string; email: string | null; name: string; phone: string | null;
      phone_verified: boolean; total_orders: number; lifetime_value: string;
      has_password: boolean; created_at: Date;
    }>(
      `SELECT
         c.id, c.email, c.name, c.phone, c.phone_verified,
         COUNT(o.id)::int               AS total_orders,
         COALESCE(SUM(o.total), 0)::text AS lifetime_value,
         (c.password_hash IS NOT NULL) AS has_password,
         c.created_at
       FROM customers c
       LEFT JOIN orders o ON o.customer_id = c.id
       WHERE c.id = $1
       GROUP BY c.id`,
      [req.customer!.id],
    );

    if (!customer) {
      res.status(404).json({ error: { message: 'Customer not found', code: 'NOT_FOUND' } });
      return;
    }

    res.json({ data: customer });
  } catch (err) {
    next(err);
  }
});

// ── POST /api/auth/link-order ─────────────────────────────────────────────────
// Attaches a guest order to the logged-in customer. Requires a verified phone
// that matches the order's phone: an order number plus an email is not proof
// of ownership (order numbers are sequential, emails are never verified).
// Returns { linked: false, reason: 'PHONE_NOT_VERIFIED' } before verification;
// verifying the phone links the order automatically.

router.post('/link-order', requireCustomerAuth, async (req, res, next) => {
  try {
    const { orderNumber } = req.body as { orderNumber?: string };
    if (!orderNumber) {
      res.status(400).json({ error: { message: 'orderNumber is required', code: 'VALIDATION_ERROR' } });
      return;
    }

    const { rows: [me] } = await pool.query<{ phone: string | null; phone_verified: boolean }>(
      'SELECT phone, phone_verified FROM customers WHERE id = $1',
      [req.customer!.id],
    );
    if (!me?.phone || !me.phone_verified) {
      res.json({ data: { linked: false, reason: 'PHONE_NOT_VERIFIED' } });
      return;
    }

    await linkGuestOrdersByPhone(req.customer!.id, me.phone);

    const { rows: [order] } = await pool.query<{ id: string }>(
      'SELECT id FROM orders WHERE order_number = $1 AND customer_id = $2',
      [orderNumber.toUpperCase(), req.customer!.id],
    );
    res.json({ data: { linked: !!order } });
  } catch (err) {
    next(err);
  }
});

/** An order saved at checkout whose Razorpay payment can still be made. */
const AWAITING_PAYMENT_SQL =
  `(payment_method = 'razorpay' AND payment_status = 'pending' AND fulfillment_status <> 'cancelled')`;

// ── POST /api/auth/claim-order ────────────────────────────────────────────────
// One-tap account creation from a WhatsApp order-confirmation magic link.
// Body: { token }. Validates the token, finds-or-creates a customer using the
// phone the token was issued for, links the order, issues a JWT.

router.post('/claim-order', async (req, res, next) => {
  try {
    const { token } = req.body as { token?: string };
    if (!token) {
      res.status(400).json({ error: { message: 'token is required', code: 'VALIDATION_ERROR' } });
      return;
    }

    const claim = await lookupClaimToken(token);
    if (!claim) {
      res.status(404).json({ error: { message: 'Invalid claim link', code: 'INVALID_TOKEN' } });
      return;
    }
    if (claim.used_at) {
      // A second tap on the same link (the payment reminder especially): the
      // page can still open the order if this browser is signed in already.
      const { rows: [o] } = await pool.query<{ order_number: string; awaiting_payment: boolean }>(
        `SELECT order_number, ${AWAITING_PAYMENT_SQL} AS awaiting_payment FROM orders WHERE id = $1`,
        [claim.order_id],
      );
      res.status(410).json({ error: {
        message: 'This claim link has already been used', code: 'TOKEN_USED',
        order_number: o?.order_number, awaiting_payment: o?.awaiting_payment ?? false,
      } });
      return;
    }
    if (new Date(claim.expires_at).getTime() < Date.now()) {
      res.status(410).json({ error: { message: 'This claim link has expired', code: 'TOKEN_EXPIRED' } });
      return;
    }

    const { rows: [order] } = await pool.query<{
      id: string; order_number: string; customer_id: string | null;
      guest_email: string | null; total: string;
      shipping_address: { name?: string };
      awaiting_payment: boolean;
    }>(
      `SELECT id, order_number, customer_id, guest_email, total::text, shipping_address,
              ${AWAITING_PAYMENT_SQL} AS awaiting_payment
         FROM orders WHERE id = $1`,
      [claim.order_id],
    );
    if (!order) {
      res.status(404).json({ error: { message: 'Order not found', code: 'NOT_FOUND' } });
      return;
    }

    // Find-or-create customer by phone.
    let customerId: string;
    let customerEmail: string | null = null;
    let customerName: string | null = null;
    let customerPhone = claim.phone;

    const { rows: [existing] } = await pool.query<{
      id: string; email: string | null; name: string | null; phone: string; is_suspended: boolean;
    }>(
      `SELECT id, email, name, phone, is_suspended FROM customers WHERE phone = $1 AND phone_verified`,
      [claim.phone],
    );

    if (existing?.is_suspended) {
      res.status(403).json({ error: { message: 'This account has been suspended. Please contact us on WhatsApp.', code: 'ACCOUNT_SUSPENDED' } });
      return;
    }

    // Only the account that verified this number is "theirs". An unverified
    // account listing it may be someone else's, so the claim gets a new account.
    if (existing) {
      customerId    = existing.id;
      customerEmail = existing.email;
      customerName  = existing.name;
      customerPhone = existing.phone;
    } else {
      const displayName = order.shipping_address?.name?.trim() || 'Customer';
      // If guest_email is already attached to a different customer, skip it on
      // this new record — they can add it later from /account/profile.
      let emailForInsert: string | null = order.guest_email;
      if (emailForInsert) {
        const { rows: clash } = await pool.query(
          `SELECT 1 FROM customers WHERE email = $1 LIMIT 1`,
          [emailForInsert],
        );
        if (clash.length > 0) emailForInsert = null;
      }
      const { rows: [created] } = await pool.query<{ id: string; email: string | null; name: string; phone: string }>(
        `INSERT INTO customers (phone, name, email, phone_verified)
         VALUES ($1, $2, $3, true)
         RETURNING id, email, name, phone`,
        [claim.phone, displayName, emailForInsert],
      );
      customerId    = created.id;
      customerEmail = created.email;
      customerName  = created.name;
      customerPhone = created.phone;
    }

    // Link the order if not already linked, and bump customer counters.
    if (!order.customer_id) {
      await pool.query(
        `UPDATE orders SET customer_id = $1, updated_at = NOW() WHERE id = $2 AND customer_id IS NULL`,
        [customerId, order.id],
      );
      await pool.query(
        `UPDATE customers
            SET total_orders   = total_orders + 1,
                lifetime_value = lifetime_value + $1,
                updated_at     = NOW()
          WHERE id = $2`,
        [parseFloat(order.total), customerId],
      );
    }

    await markClaimTokenUsed(token);

    // The claim link proved ownership of this phone, so the customer's other
    // guest orders placed with it belong to them too.
    await linkGuestOrdersByPhone(customerId, claim.phone).catch((e) =>
      console.error('[claim-order] linking guest orders failed:', e));

    const jwtToken = jwt.sign(
      { id: customerId, email: customerEmail, name: customerName, phone: customerPhone, sub: 'customer' },
      JWT_SECRET(),
      { expiresIn: JWT_EXPIRES },
    );

    res.json({
      data: {
        token: jwtToken,
        customer: { id: customerId, email: customerEmail, name: customerName, phone: customerPhone },
        order_number: order.order_number,
        awaiting_payment: order.awaiting_payment,
      },
    });
  } catch (err) {
    next(err);
  }
});

// ── POST /api/auth/change-password ────────────────────────────────────────────

router.post('/change-password', requireCustomerAuth, async (req, res, next) => {
  try {
    // Accept either camelCase or snake_case for compatibility with both
    // the web profile page and any older clients.
    const body = req.body as {
      currentPassword?: string; newPassword?: string;
      current_password?: string; new_password?: string;
    };
    const currentPassword = body.currentPassword ?? body.current_password ?? '';
    const newPassword     = body.newPassword     ?? body.new_password     ?? '';

    if (!newPassword) {
      res.status(400).json({ error: { message: 'newPassword is required', code: 'VALIDATION_ERROR' } });
      return;
    }
    if (newPassword.length < 8) {
      res.status(400).json({ error: { message: 'New password must be at least 8 characters', code: 'VALIDATION_ERROR' } });
      return;
    }

    const { rows: [customer] } = await pool.query<{ password_hash: string | null }>(
      'SELECT password_hash FROM customers WHERE id = $1',
      [req.customer!.id],
    );

    // If a password is already set, the current password must match. If the
    // account has no password (WhatsApp-only signup), the customer can set
    // one without proving they know an existing password — the authenticated
    // session is the authorisation.
    if (customer?.password_hash) {
      if (!currentPassword) {
        res.status(400).json({ error: { message: 'currentPassword is required', code: 'VALIDATION_ERROR' } });
        return;
      }
      const valid = await bcrypt.compare(currentPassword, customer.password_hash);
      if (!valid) {
        res.status(401).json({ error: { message: 'Current password is incorrect', code: 'INVALID_CREDENTIALS' } });
        return;
      }
    }

    const newHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    await pool.query('UPDATE customers SET password_hash = $1, updated_at = NOW() WHERE id = $2', [newHash, req.customer!.id]);

    // Security alert via WhatsApp (fire-and-forget)
    if (req.customer!.phone) {
      sendPasswordChanged(req.customer!.phone, req.customer!.name);
    }

    res.json({ data: { message: 'Password updated successfully' } });
  } catch (err) {
    next(err);
  }
});

// ── POST /api/auth/send-login-link ───────────────────────────────────────────
// Passwordless login: find account by email or phone, send WhatsApp magic link.
// No auth required — this is the entry point for unauthenticated users.

router.post('/send-login-link', async (req, res, next) => {
  try {
    const { identifier } = req.body as { identifier?: string };
    if (!identifier?.trim()) {
      res.status(400).json({ error: { message: 'Email or mobile number is required', code: 'VALIDATION_ERROR' } });
      return;
    }

    const trimmed  = identifier.trim();
    const byEmail  = isEmail(trimmed);
    const lookupVal = byEmail ? trimmed.toLowerCase() : cleanPhone(trimmed);

    // A link goes only to a verified number: sending one to a number the
    // account merely lists would sign its real owner in to someone else's account.
    const { rows: [customer] } = await pool.query<{
      id: string; name: string; phone: string | null; email: string | null;
    }>(
      byEmail
        ? 'SELECT id, name, phone, email FROM customers WHERE email = $1 AND phone_verified'
        : 'SELECT id, name, phone, email FROM customers WHERE phone = $1 AND phone_verified',
      [lookupVal],
    );

    // Always respond with success to prevent account enumeration
    if (!customer?.phone) {
      // No account, or no verified phone on it — can't send WhatsApp.
      // Respond as if we sent a link, with a synthesised session_id so the laptop
      // can still show a "waiting" UI without revealing the account doesn't exist.
      // The session simply expires after 15 minutes since nothing approves it.
      const fakeId = (await import('crypto')).randomBytes(16).toString('hex');
      res.json({ data: {
        message:    'If an account exists, a login link has been sent via WhatsApp.',
        session_id: fakeId,
      }});
      return;
    }

    let loginSessionId: string;
    try {
      const token   = await createLoginToken(customer.phone, customer.id);
      loginSessionId = await createPairing(token, 'login');
      sendLoginLink(customer.phone, customer.name, token); // fire-and-forget
    } catch (err) {
      if ((err as Error).message === 'RATE_LIMITED') {
        res.status(429).json({ error: { message: 'Too many requests. Please wait a few minutes before trying again.', code: 'RATE_LIMITED' } });
        return;
      }
      throw err;
    }

    res.json({ data: {
      message:    'If an account exists, a login link has been sent via WhatsApp.',
      session_id: loginSessionId,
    }});
  } catch (err) {
    next(err);
  }
});

// ── POST /api/auth/verify-login-link ─────────────────────────────────────────
// Called by /login-link?t=<token> — verifies token and returns a full JWT.
// No auth required — token proves identity.

router.post('/verify-login-link', async (req, res, next) => {
  try {
    const { token } = req.body as { token?: string };
    if (!token) {
      res.status(400).json({ error: { message: 'token is required', code: 'VALIDATION_ERROR' } });
      return;
    }

    let phone: string;
    let customerId: string;
    try {
      ({ phone, customerId } = await verifyToken(token, 'login'));
    } catch (err) {
      tokenError(res, err, 'login');
      return;
    }

    // The account the link was sent for, and only while it still holds this
    // verified number.
    const { rows: [customer] } = await pool.query<{
      id: string; email: string | null; name: string; phone: string | null; is_suspended: boolean;
    }>(
      'SELECT id, email, name, phone, is_suspended FROM customers WHERE id = $1 AND phone = $2 AND phone_verified',
      [customerId, phone],
    );

    if (!customer) {
      res.status(404).json({ error: { message: 'Account not found', code: 'NOT_FOUND' } });
      return;
    }
    if (customer.is_suspended) {
      res.status(403).json({ error: { message: 'This account has been suspended. Please contact us on WhatsApp.', code: 'ACCOUNT_SUSPENDED' } });
      return;
    }

    // The link was delivered to this phone on WhatsApp, which proves ownership.
    await linkGuestOrdersByPhone(customer.id, phone).catch((e) =>
      console.error('[verify-login-link] linking guest orders failed:', e));

    const freshToken = jwt.sign(
      { id: customer.id, email: customer.email, name: customer.name, phone: customer.phone, sub: 'customer' },
      JWT_SECRET(),
      { expiresIn: JWT_EXPIRES },
    );

    // If a laptop is polling for this magic link, hand it the JWT
    await markApproved(token, { token: freshToken, customer }).catch(() => {});

    res.json({ data: { token: freshToken, customer } });
  } catch (err) {
    next(err);
  }
});

// ── POST /api/auth/send-verification ─────────────────────────────────────────
// (Re)sends a magic-link verification message to the customer's phone.
// Requires auth — we look up the phone from the DB.

router.post('/send-verification', requireCustomerAuth, async (req, res, next) => {
  try {
    const phone = req.customer!.phone;
    if (!phone) {
      res.status(400).json({ error: { message: 'No phone number on this account', code: 'NO_PHONE' } });
      return;
    }

    const { rows: [c] } = await pool.query<{ phone_verified: boolean; name: string }>(
      'SELECT phone_verified, name FROM customers WHERE id = $1',
      [req.customer!.id],
    );
    if (c?.phone_verified) {
      res.status(409).json({ error: { message: 'Phone already verified', code: 'ALREADY_VERIFIED' } });
      return;
    }
    const { rowCount: owned } = await pool.query(
      'SELECT 1 FROM customers WHERE phone = $1 AND phone_verified AND id <> $2',
      [phone, req.customer!.id],
    );
    if (owned) {
      res.status(409).json(PHONE_TAKEN);
      return;
    }

    let verifySessionId: string;
    try {
      const token     = await createVerificationToken(phone, req.customer!.id);
      verifySessionId = await createPairing(token, 'verify');
      sendVerificationLink(phone, c?.name ?? req.customer!.name, token);
    } catch (err) {
      if ((err as Error).message === 'RATE_LIMITED') {
        res.status(429).json({ error: { message: 'Too many requests. Please wait a few minutes before trying again.', code: 'RATE_LIMITED' } });
        return;
      }
      throw err;
    }

    res.json({ data: { message: 'Verification link sent', session_id: verifySessionId } });
  } catch (err) {
    next(err);
  }
});

// ── POST /api/auth/verify-phone ───────────────────────────────────────────────
// Called by the /verify-phone frontend page after the user taps the magic link.
// No auth required — the token itself proves phone ownership.
// Returns a fresh JWT so the user is logged in even if they opened the link
// in a fresh browser (e.g. from WhatsApp on a different device).

router.post('/verify-phone', async (req, res, next) => {
  try {
    const { token } = req.body as { token?: string };
    if (!token) {
      res.status(400).json({ error: { message: 'token is required', code: 'VALIDATION_ERROR' } });
      return;
    }

    let phone: string;
    let customerId: string;
    try {
      ({ phone, customerId } = await verifyToken(token, 'verify'));
    } catch (err) {
      tokenError(res, err, 'verify');
      return;
    }

    // Verify the number on the one account the link was sent for, provided it
    // still lists that number. The unique index refuses a second verified owner.
    let customer: { id: string; email: string | null; name: string; phone: string | null } | undefined;
    try {
      ({ rows: [customer] } = await pool.query<{ id: string; email: string | null; name: string; phone: string | null }>(
        `UPDATE customers SET phone_verified = true, updated_at = NOW()
          WHERE id = $1 AND phone = $2
          RETURNING id, email, name, phone`,
        [customerId, phone],
      ));
    } catch (err) {
      if (isUniqueViolation(err)) {
        res.status(409).json(PHONE_TAKEN);
        return;
      }
      throw err;
    }

    if (!customer) {
      res.status(422).json({ error: { message: 'This link is for a number that is no longer on the account.', code: 'PHONE_CHANGED' } });
      return;
    }

    // Phone ownership is now proven — attach the guest orders placed with it.
    await linkGuestOrdersByPhone(customer.id, phone).catch((e) =>
      console.error('[verify-phone] linking guest orders failed:', e));

    const freshToken = jwt.sign(
      { id: customer.id, email: customer.email, name: customer.name, phone: customer.phone, sub: 'customer' },
      JWT_SECRET(),
      { expiresIn: JWT_EXPIRES },
    );

    // If a laptop is polling for this verification, signal it now.
    // payload includes the customer (with phone_verified=true) so the laptop
    // can refresh its UI without an extra /auth/me call.
    await markApproved(token, {
      verified: true,
      token:    freshToken,
      customer: { ...customer, phone_verified: true },
    }).catch(() => {});

    res.json({ data: { verified: true, token: freshToken, customer } });
  } catch (err) {
    next(err);
  }
});

// ── POST /api/auth/magic-link/preview ─────────────────────────────────────────
// Says which account a WhatsApp link is for, without using the link up, so the
// page can ask "is this you?" before anything happens. Body: { token, purpose }.
// Only the person holding the link (sent to that number) can call it.

function parsePurpose(v: unknown): TokenPurpose | null {
  return v === 'login' || v === 'verify' ? v : null;
}

router.post('/magic-link/preview', async (req, res, next) => {
  try {
    const { token } = req.body as { token?: string };
    const purpose = parsePurpose((req.body as { purpose?: unknown }).purpose);
    if (!token || !purpose) {
      res.status(400).json({ error: { message: 'token and purpose are required', code: 'VALIDATION_ERROR' } });
      return;
    }

    let customerId: string;
    try {
      ({ customerId } = await peekToken(token, purpose));
    } catch (err) {
      tokenError(res, err, purpose);
      return;
    }

    const { rows: [c] } = await pool.query<{ name: string; email: string | null }>(
      'SELECT name, email FROM customers WHERE id = $1',
      [customerId],
    );
    if (!c) {
      res.status(404).json({ error: { message: 'Account not found', code: 'NOT_FOUND' } });
      return;
    }
    res.json({ data: { purpose, name: c.name, email: maskEmail(c.email) } });
  } catch (err) {
    next(err);
  }
});

// ── POST /api/auth/magic-link/decline ─────────────────────────────────────────
// "This wasn't me": uses the link up so it can no longer be approved, and
// tells the device that asked for it. Body: { token, purpose }.

router.post('/magic-link/decline', async (req, res, next) => {
  try {
    const { token } = req.body as { token?: string };
    const purpose = parsePurpose((req.body as { purpose?: unknown }).purpose);
    if (!token || !purpose) {
      res.status(400).json({ error: { message: 'token and purpose are required', code: 'VALIDATION_ERROR' } });
      return;
    }
    try {
      await verifyToken(token, purpose);
    } catch (err) {
      tokenError(res, err, purpose);
      return;
    }
    await markDeclined(token).catch(() => {});
    res.json({ data: { declined: true } });
  } catch (err) {
    next(err);
  }
});

// ── GET /api/auth/magic-session/:id ──────────────────────────────────────────
// Polled by the requesting laptop every 1–2s. Returns 'pending' until the
// phone approves the link (by visiting /verify-phone or /login-link), at
// which point it returns 'approved' with the payload (JWT + customer) and
// the session is deleted (single-use).

router.get('/magic-session/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!/^[a-f0-9]{32}$/.test(id)) {
      res.status(400).json({ error: { message: 'Invalid session id', code: 'VALIDATION_ERROR' } });
      return;
    }
    const result = await pollSession(id);
    res.json({ data: result });
  } catch (err) {
    next(err);
  }
});

export default router;
