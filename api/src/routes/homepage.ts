import { Router } from 'express';
import pool from '../db/client';
import { getRedisClient } from '../redis';
import { bannerSlides, cleanBarStyle, livePromos, type AnnouncementBar } from '../services/promotions';

const router = Router();
const CACHE_KEY = 'homepage:blocks';
const CACHE_TTL_SECONDS = 300;

// GET /api/homepage/blocks
router.get('/blocks', async (_req, res, next) => {
  try {
    // Try Redis cache first
    let redis: Awaited<ReturnType<typeof getRedisClient>> | null = null;
    try {
      redis = await getRedisClient();
      const cached = await redis.get(CACHE_KEY);
      if (cached) {
        res.json({ data: await withLiveSlides(JSON.parse(cached)), cached: true });
        return;
      }
    } catch {
      // Redis unavailable — fall through to DB
    }

    const { rows } = await pool.query(
      `SELECT id, type, display_order, is_active, payload
       FROM homepage_blocks
       WHERE is_active = TRUE
       ORDER BY display_order`
    );

    // Populate cache
    if (redis) {
      try {
        await redis.set(CACHE_KEY, JSON.stringify(rows), { EX: CACHE_TTL_SECONDS });
      } catch {
        // Cache write failure is non-fatal
      }
    }

    res.json({ data: await withLiveSlides(rows) });
  } catch (err) {
    next(err);
  }
});

interface Block { type: string; payload: Record<string, unknown> }

/**
 * Banners as their slides showing now. The cache holds blocks as saved;
 * dates and coupons are checked on each request, so a slide comes and goes on
 * time. A banner with no slide showing is left out.
 */
async function withLiveSlides(blocks: Block[]): Promise<Block[]> {
  const out: Block[] = [];
  for (const b of blocks) {
    if (b.type !== 'banner') { out.push(b); continue; }
    const slides = await livePromos(bannerSlides(b.payload ?? {}));
    if (slides.length) out.push({ ...b, payload: { ...b.payload, slides } });
  }
  return out;
}

// GET /api/homepage/announcement — the bar above the menu on every page, or
// null when it is off or has no message showing now.
router.get('/announcement', async (_req, res, next) => {
  try {
    const { rows: [row] } = await pool.query<{ value: AnnouncementBar }>(
      `SELECT value FROM settings WHERE key = 'announcement_bar'`,
    );
    const bar = row?.value;
    if (!bar?.enabled || !Array.isArray(bar.messages)) { res.json({ data: null }); return; }
    const messages = await livePromos(bar.messages.filter((m) => m?.text?.trim()));
    res.json({
      data: messages.length
        ? { rotate_seconds: bar.rotate_seconds ?? 5, bg_color: bar.bg_color ?? null, text_color: bar.text_color ?? null,
            style: cleanBarStyle(bar.style), messages }
        : null,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
