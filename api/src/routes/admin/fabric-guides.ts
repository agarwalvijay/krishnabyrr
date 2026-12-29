import { Router } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import path from 'path';
import fs from 'fs';
import { randomUUID } from 'crypto';
import pool from '../../db/client';
import { getRedisClient } from '../../redis';
import { toSlug } from '../../utils/slug';
import { refreshStorefront } from '../../services/storefront-refresh';
import { FABRIC_GUIDES_CACHE_KEY } from '../fabric-guides';

// "Know your fabric" guides. Mounted at /api/admin/fabric-guides behind
// requireAuth + catalog_manager (routes/admin/index.ts).

const router = Router();

const UPLOAD_DIR = path.resolve(__dirname, '../../../uploads');
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('Only image files are allowed'));
  },
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** After any change: drop the API cache, then have the storefront rebuild its pages. */
async function changed(): Promise<void> {
  try { await (await getRedisClient()).del(FABRIC_GUIDES_CACHE_KEY); } catch { /* non-fatal */ }
  void refreshStorefront();
}

/**
 * How the storefront matches a guide to a category name or slug
 * (normalizeFabricKey in apps/web/lib/fabric-guides.ts): keep the two alike.
 */
function fabricKey(value: string): string {
  return value.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

interface LinkedCategory { id: string; name: string; slug: string; live_products: number }

/** The categories each guide shows on, by the storefront's matching rule. */
async function linkedCategories(): Promise<Map<string, LinkedCategory[]>> {
  const { rows } = await pool.query<LinkedCategory>(
    `SELECT c.id, c.name, c.slug,
            (SELECT COUNT(*) FROM product_categories pc
               JOIN products p ON p.id = pc.product_id AND p.status = 'active'
              WHERE pc.category_id = c.id)::int AS live_products
       FROM categories c`
  );
  const byKey = new Map<string, LinkedCategory[]>();
  for (const c of rows) {
    for (const key of new Set([fabricKey(c.slug), fabricKey(c.name)])) {
      byKey.set(key, [...(byKey.get(key) ?? []), c]);
    }
  }
  return byKey;
}

function withCategories<T extends { slug: string; name: string }>(guide: T, byKey: Map<string, LinkedCategory[]>) {
  const found = new Map<string, LinkedCategory>();
  for (const key of [fabricKey(guide.slug), fabricKey(guide.name)]) {
    for (const c of byKey.get(key) ?? []) found.set(c.id, c);
  }
  return { ...guide, categories: [...found.values()] };
}

// ── Validation ────────────────────────────────────────────────────────────────

type Body = Record<string, unknown>;
interface Problem { field: string; message: string }

const TEXT_FIELDS = { tagline: 300, origin: 300, feel: 600, drape: 600, why_it_stands_out: 3000 } as const;
const LIST_FIELDS = ['best_for', 'care', 'styling_notes'] as const;

/** The columns to write, from a create (all) or an edit (only what was sent). */
function readGuide(body: Body, creating: boolean): { values: Record<string, unknown>; problems: Problem[] } {
  const values: Record<string, unknown> = {};
  const problems: Problem[] = [];

  if (creating || body.name !== undefined) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) problems.push({ field: 'name', message: 'Give the fabric a name' });
    else if (name.length > 120) problems.push({ field: 'name', message: 'Keep the name under 120 characters' });
    else values.name = name;
  }

  if (body.slug !== undefined || creating) {
    const raw = typeof body.slug === 'string' ? body.slug.trim().toLowerCase() : '';
    const slug = raw || (typeof values.name === 'string' ? toSlug(values.name) : '');
    if (!slug || !SLUG_RE.test(slug)) {
      problems.push({ field: 'slug', message: 'Use lowercase letters, numbers and hyphens, like maheshwari-silk' });
    } else values.slug = slug;
  }

  for (const [field, max] of Object.entries(TEXT_FIELDS)) {
    if (body[field] === undefined) continue;
    const v = typeof body[field] === 'string' ? (body[field] as string).trim() : '';
    if (v.length > max) problems.push({ field, message: `Keep this under ${max} characters` });
    else values[field] = v;
  }

  for (const field of LIST_FIELDS) {
    if (body[field] === undefined) continue;
    if (!Array.isArray(body[field])) { problems.push({ field, message: 'Expected a list' }); continue; }
    const items = (body[field] as unknown[])
      .map((x) => (typeof x === 'string' ? x.trim() : ''))
      .filter(Boolean);
    if (items.length > 20 || items.some((x) => x.length > 300)) {
      problems.push({ field, message: 'Up to 20 lines of up to 300 characters' });
    } else values[field] = items;
  }

  if (body.is_active !== undefined) values.is_active = Boolean(body.is_active);
  if (body.display_order !== undefined) {
    const n = Number(body.display_order);
    if (!Number.isInteger(n)) problems.push({ field: 'display_order', message: 'Expected a whole number' });
    else values.display_order = n;
  }

  return { values, problems };
}

function sendProblems(res: import('express').Response, problems: Problem[]) {
  res.status(422).json({
    error: { message: problems[0].message, code: 'VALIDATION_ERROR', fields: problems },
  });
}

function isSlugTaken(err: unknown): boolean {
  const e = err as { code?: string; constraint?: string };
  return e.code === '23505' && (e.constraint ?? '').includes('slug');
}

const SLUG_TAKEN = { message: 'Another guide already uses this web address', code: 'SLUG_TAKEN' };

// ── Routes ────────────────────────────────────────────────────────────────────

// GET /api/admin/fabric-guides — every guide, with the categories it shows on
router.get('/', async (_req, res, next) => {
  try {
    const [{ rows }, byKey] = await Promise.all([
      pool.query('SELECT * FROM fabric_guides ORDER BY display_order, name'),
      linkedCategories(),
    ]);
    res.json({ data: rows.map((g) => withCategories(g, byKey)) });
  } catch (err) { next(err); }
});

// PUT /api/admin/fabric-guides/reorder — { ids: [...] } in the new order.
// Declared before /:id.
router.put('/reorder', async (req, res, next) => {
  try {
    const ids = (req.body as Body).ids;
    if (!Array.isArray(ids) || ids.length === 0 || !ids.every((x) => typeof x === 'string' && UUID_RE.test(x))) {
      res.status(422).json({ error: { message: 'ids must be a list of guide ids', code: 'VALIDATION_ERROR' } });
      return;
    }
    await pool.query(
      `UPDATE fabric_guides g SET display_order = o.ord * 10, updated_at = NOW()
         FROM unnest($1::uuid[]) WITH ORDINALITY AS o(id, ord)
        WHERE g.id = o.id`,
      [ids]
    );
    await changed();
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// GET /api/admin/fabric-guides/:id
router.get('/:id', async (req, res, next) => {
  try {
    if (!UUID_RE.test(req.params.id)) { res.status(404).json({ error: { message: 'Guide not found', code: 'NOT_FOUND' } }); return; }
    const { rows: [guide] } = await pool.query('SELECT * FROM fabric_guides WHERE id = $1', [req.params.id]);
    if (!guide) { res.status(404).json({ error: { message: 'Guide not found', code: 'NOT_FOUND' } }); return; }
    res.json({ data: withCategories(guide, await linkedCategories()) });
  } catch (err) { next(err); }
});

// POST /api/admin/fabric-guides
router.post('/', async (req, res, next) => {
  try {
    const { values, problems } = readGuide(req.body as Body, true);
    if (problems.length) { sendProblems(res, problems); return; }
    if (values.display_order === undefined) {
      const { rows: [{ next_order }] } = await pool.query(
        'SELECT COALESCE(MAX(display_order), 0) + 10 AS next_order FROM fabric_guides'
      );
      values.display_order = next_order;
    }
    const cols = Object.keys(values);
    const { rows: [guide] } = await pool.query(
      `INSERT INTO fabric_guides (${cols.join(', ')})
       VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
      Object.values(values)
    );
    await changed();
    res.status(201).json({ data: guide });
  } catch (err) {
    if (isSlugTaken(err)) { res.status(409).json({ error: SLUG_TAKEN }); return; }
    next(err);
  }
});

// PUT /api/admin/fabric-guides/:id — any of the fields
router.put('/:id', async (req, res, next) => {
  try {
    if (!UUID_RE.test(req.params.id)) { res.status(404).json({ error: { message: 'Guide not found', code: 'NOT_FOUND' } }); return; }
    const { values, problems } = readGuide(req.body as Body, false);
    if (problems.length) { sendProblems(res, problems); return; }
    const cols = Object.keys(values);
    const sets = [...cols.map((c, i) => `${c} = $${i + 1}`), 'updated_at = NOW()'];
    const { rows: [guide] } = await pool.query(
      `UPDATE fabric_guides SET ${sets.join(', ')} WHERE id = $${cols.length + 1} RETURNING *`,
      [...Object.values(values), req.params.id]
    );
    if (!guide) { res.status(404).json({ error: { message: 'Guide not found', code: 'NOT_FOUND' } }); return; }
    await changed();
    res.json({ data: guide });
  } catch (err) {
    if (isSlugTaken(err)) { res.status(409).json({ error: SLUG_TAKEN }); return; }
    next(err);
  }
});

// DELETE /api/admin/fabric-guides/:id
router.delete('/:id', async (req, res, next) => {
  try {
    if (!UUID_RE.test(req.params.id)) { res.status(404).json({ error: { message: 'Guide not found', code: 'NOT_FOUND' } }); return; }
    const { rows: [guide] } = await pool.query('DELETE FROM fabric_guides WHERE id = $1 RETURNING id', [req.params.id]);
    if (!guide) { res.status(404).json({ error: { message: 'Guide not found', code: 'NOT_FOUND' } }); return; }
    await changed();
    res.json({ data: guide });
  } catch (err) { next(err); }
});

// POST /api/admin/fabric-guides/:id/image — multipart "image"; replaces the picture
router.post('/:id/image', upload.single('image'), async (req, res, next) => {
  try {
    if (!UUID_RE.test(req.params.id)) { res.status(404).json({ error: { message: 'Guide not found', code: 'NOT_FOUND' } }); return; }
    if (!req.file) { res.status(400).json({ error: { message: 'No image file provided', code: 'NO_FILE' } }); return; }
    const { rows: [exists] } = await pool.query('SELECT id FROM fabric_guides WHERE id = $1', [req.params.id]);
    if (!exists) { res.status(404).json({ error: { message: 'Guide not found', code: 'NOT_FOUND' } }); return; }

    // Shown at up to ~1000px wide (3:2) on the guide page.
    const filename = `${randomUUID()}.webp`;
    await sharp(req.file.buffer)
      .rotate()
      .resize({ width: 1600, withoutEnlargement: true })
      .webp({ quality: 85, effort: 5 })
      .toFile(path.join(UPLOAD_DIR, filename));

    const { rows: [guide] } = await pool.query(
      'UPDATE fabric_guides SET image = $1, updated_at = NOW() WHERE id = $2 RETURNING *',
      [`/uploads/${filename}`, req.params.id]
    );
    await changed();
    res.json({ data: guide });
  } catch (err) { next(err); }
});

// DELETE /api/admin/fabric-guides/:id/image
router.delete('/:id/image', async (req, res, next) => {
  try {
    if (!UUID_RE.test(req.params.id)) { res.status(404).json({ error: { message: 'Guide not found', code: 'NOT_FOUND' } }); return; }
    const { rows: [guide] } = await pool.query(
      'UPDATE fabric_guides SET image = NULL, updated_at = NOW() WHERE id = $1 RETURNING *',
      [req.params.id]
    );
    if (!guide) { res.status(404).json({ error: { message: 'Guide not found', code: 'NOT_FOUND' } }); return; }
    await changed();
    res.json({ data: guide });
  } catch (err) { next(err); }
});

export default router;
