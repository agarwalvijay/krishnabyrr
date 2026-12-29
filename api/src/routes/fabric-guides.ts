import { Router } from 'express';
import pool from '../db/client';
import { getRedisClient } from '../redis';

const router = Router();
export const FABRIC_GUIDES_CACHE_KEY = 'fabric-guides:live';
const CACHE_TTL_SECONDS = 300;

export const PUBLIC_GUIDE_COLUMNS = `slug, name, tagline, origin, feel, drape, best_for,
  why_it_stands_out, care, styling_notes, image, display_order`;

// GET /api/fabric-guides — the live guides, in display order
router.get('/', async (_req, res, next) => {
  try {
    let redis: Awaited<ReturnType<typeof getRedisClient>> | null = null;
    try {
      redis = await getRedisClient();
      const cached = await redis.get(FABRIC_GUIDES_CACHE_KEY);
      if (cached) { res.json({ data: JSON.parse(cached), cached: true }); return; }
    } catch { /* Redis unavailable: read the database */ }

    const { rows } = await pool.query(
      `SELECT ${PUBLIC_GUIDE_COLUMNS} FROM fabric_guides
       WHERE is_active = TRUE ORDER BY display_order, name`
    );

    if (redis) {
      try { await redis.set(FABRIC_GUIDES_CACHE_KEY, JSON.stringify(rows), { EX: CACHE_TTL_SECONDS }); } catch { /* non-fatal */ }
    }
    res.json({ data: rows });
  } catch (err) { next(err); }
});

export default router;
