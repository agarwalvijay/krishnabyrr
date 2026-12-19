/**
 * Fixed-window rate limiting backed by Redis.
 *
 * Used to slow down password guessing on the customer and admin login
 * endpoints and coupon-code guessing on the cart. Fails OPEN: if Redis is
 * unreachable the request is allowed, so an outage never locks real users out.
 */

import { Request } from 'express';
import { getRedisClient } from '../redis';

const PREFIX = 'rl:';

/**
 * Best-effort client IP. Production traffic arrives via Cloudflare → nginx →
 * Next.js rewrite → API, so the socket address is always localhost; Cloudflare
 * puts the real client in CF-Connecting-IP. These headers can be forged by
 * anyone who reaches the origin directly, which is why every limiter that
 * matters is also keyed on the account identifier, not only the IP.
 */
export function clientIp(req: Request): string {
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf) return cf.trim();
  const xff = req.headers['x-forwarded-for'];
  const first = (Array.isArray(xff) ? xff[0] : xff)?.split(',')[0]?.trim();
  return first || req.socket.remoteAddress || 'unknown';
}

/** Current count for a key, without incrementing. */
export async function peek(key: string): Promise<number> {
  try {
    const redis = await getRedisClient();
    const v = await redis.get(PREFIX + key);
    return v ? parseInt(v, 10) : 0;
  } catch {
    return 0;
  }
}

/** Increments a key, starting its window on first hit. Returns the new count. */
export async function hit(key: string, windowSeconds: number): Promise<number> {
  try {
    const redis = await getRedisClient();
    const k = PREFIX + key;
    const n = await redis.incr(k);
    if (n === 1) await redis.expire(k, windowSeconds);
    return n;
  } catch {
    return 0;
  }
}

export async function reset(key: string): Promise<void> {
  try {
    const redis = await getRedisClient();
    await redis.del(PREFIX + key);
  } catch {
    // ignore
  }
}

// ── Login throttling ──────────────────────────────────────────────────────────
// Per account: 10 failed attempts per 15 minutes (cleared on success).
// Per IP:      30 attempts per 15 minutes, successful or not.

const LOGIN_WINDOW_SECONDS  = 15 * 60;
const LOGIN_MAX_PER_ACCOUNT = 10;
const LOGIN_MAX_PER_IP      = 30;

export interface LoginThrottle {
  /** true when the caller should be refused with 429 before checking the password. */
  blocked: boolean;
  /** Record a failed attempt against the account. */
  fail: () => Promise<void>;
  /** Clear the account's failure count after a successful login. */
  succeed: () => Promise<void>;
}

export async function loginThrottle(
  scope: 'customer' | 'admin',
  identifier: string,
  req: Request,
): Promise<LoginThrottle> {
  const accountKey = `login:${scope}:acct:${identifier.toLowerCase()}`;
  const ipKey      = `login:${scope}:ip:${clientIp(req)}`;

  const [accountFailures, ipAttempts] = await Promise.all([
    peek(accountKey),
    hit(ipKey, LOGIN_WINDOW_SECONDS),
  ]);

  return {
    blocked: accountFailures >= LOGIN_MAX_PER_ACCOUNT || ipAttempts > LOGIN_MAX_PER_IP,
    fail:    async () => { await hit(accountKey, LOGIN_WINDOW_SECONDS); },
    succeed: async () => { await reset(accountKey); },
  };
}

export const TOO_MANY_LOGIN_ATTEMPTS = {
  error: {
    message: 'Too many login attempts. Please wait 15 minutes, or log in with a WhatsApp link instead.',
    code:    'RATE_LIMITED',
  },
} as const;
