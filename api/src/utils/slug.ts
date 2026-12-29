import pool from '../db/client';

/** Longest slug we generate; a longer name is cut at a word boundary. */
const MAX_SLUG = 60;

/**
 * URL slug from a name: "Navy Blue Maheshwari Silk Suit" -> "navy-blue-maheshwari-silk-suit".
 * Accents are folded ("Chikankārī" -> "chikankari"), "&" reads as "and",
 * apostrophes vanish ("Women's" -> "womens"), anything else becomes a single
 * hyphen, and long names are cut at the last whole word within MAX_SLUG.
 * Returns '' when nothing usable is left (e.g. a name only in Devanagari);
 * the unique* helpers then fall back to a generic word.
 *
 * Keep in step with apps/admin/src/lib/slug.ts, which previews it while typing.
 */
export function toSlug(text: string): string {
  const slug = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['\u2019]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (slug.length <= MAX_SLUG) return slug;
  const cut = slug.slice(0, MAX_SLUG + 1);
  const lastBreak = cut.lastIndexOf('-');
  return (lastBreak >= 20 ? cut.slice(0, lastBreak) : slug.slice(0, MAX_SLUG)).replace(/-+$/, '');
}

/**
 * Returns a slug that is unique in the products table.
 * Appends -2, -3, ... if the base slug is already taken.
 * Pass excludeId to allow the product itself to keep its slug on update.
 */
export async function uniqueProductSlug(
  base: string,
  excludeId?: string
): Promise<string> {
  base = base || 'product';
  let slug = base;
  let n = 1;
  while (true) {
    const sql = excludeId
      ? 'SELECT 1 FROM products WHERE slug = $1 AND id != $2'
      : 'SELECT 1 FROM products WHERE slug = $1';
    const params = excludeId ? [slug, excludeId] : [slug];
    const { rowCount } = await pool.query(sql, params);
    if (!rowCount) return slug;
    n++;
    slug = `${base}-${n}`;
  }
}

/** Same but for categories */
export async function uniqueCategorySlug(
  base: string,
  excludeId?: string
): Promise<string> {
  base = base || 'category';
  let slug = base;
  let n = 1;
  while (true) {
    const sql = excludeId
      ? 'SELECT 1 FROM categories WHERE slug = $1 AND id != $2'
      : 'SELECT 1 FROM categories WHERE slug = $1';
    const params = excludeId ? [slug, excludeId] : [slug];
    const { rowCount } = await pool.query(sql, params);
    if (!rowCount) return slug;
    n++;
    slug = `${base}-${n}`;
  }
}

/** Same but for collections */
export async function uniqueCollectionSlug(
  base: string,
  excludeId?: string
): Promise<string> {
  base = base || 'collection';
  let slug = base;
  let n = 1;
  while (true) {
    const sql = excludeId
      ? 'SELECT 1 FROM collections WHERE slug = $1 AND id != $2'
      : 'SELECT 1 FROM collections WHERE slug = $1';
    const params = excludeId ? [slug, excludeId] : [slug];
    const { rowCount } = await pool.query(sql, params);
    if (!rowCount) return slug;
    n++;
    slug = `${base}-${n}`;
  }
}

/**
 * Auto-generates a SKU: KB-[3-letter name code]-[last 4 digits of timestamp]
 */
export function autoSku(name: string): string {
  const code = name
    .replace(/[^A-Za-z]/g, '')
    .substring(0, 3)
    .toUpperCase()
    .padEnd(3, 'X');
  const ts = Date.now().toString().slice(-4);
  return `KB-${code}-${ts}`;
}
