import { serverFetch, imageUrl } from './api';

/**
 * "Know your fabric" guides. They are managed in the admin (Fabric guides) and
 * served by the API at /api/fabric-guides. A guide shows on a product page,
 * and as an info link in the header menu, when its slug or name matches one
 * of the product's categories (or a legacy fabric tag): see normalizeFabricKey.
 */
export interface FabricGuide {
  slug: string;
  name: string;
  tagline: string;
  origin: string;
  feel: string;
  drape: string;
  bestFor: string[];
  whyItStandsOut: string;
  care: string[];
  stylingNotes: string[];
  /** Ready-to-use picture address, or undefined for a guide without one. */
  image?: string;
}

interface GuideRow {
  slug: string;
  name: string;
  tagline: string;
  origin: string;
  feel: string;
  drape: string;
  best_for: string[];
  why_it_stands_out: string;
  care: string[];
  styling_notes: string[];
  image: string | null;
}

/**
 * The guides' first pictures live in the storefront's own public folder
 * (/fabrics/*.jpg); pictures uploaded in the admin are served from /uploads.
 */
function guideImage(path: string | null): string | undefined {
  if (!path) return undefined;
  return path.startsWith('/fabrics/') ? path : imageUrl(path);
}

/** The live guides, in display order. An empty list if the API cannot be reached. */
export async function getFabricGuides(): Promise<FabricGuide[]> {
  const rows = await serverFetch<GuideRow[]>('/api/fabric-guides', { revalidate: 300 }).catch(() => []);
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => ({
    slug: r.slug,
    name: r.name,
    tagline: r.tagline,
    origin: r.origin,
    feel: r.feel,
    drape: r.drape,
    bestFor: r.best_for ?? [],
    whyItStandsOut: r.why_it_stands_out,
    care: r.care ?? [],
    stylingNotes: r.styling_notes ?? [],
    image: guideImage(r.image),
  }));
}

/**
 * How a category name or slug is matched to a guide. The API's admin list
 * (api/src/routes/admin/fabric-guides.ts, fabricKey) uses the same rule to
 * show which categories a guide appears on: keep the two alike.
 */
export function normalizeFabricKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Finds a guide by a category slug or name (or a legacy fabric tag). */
export type FabricGuideLookup = (value: string | null | undefined) => FabricGuide | null;

export function makeFabricGuideLookup(guides: FabricGuide[]): FabricGuideLookup {
  const byKey = new Map<string, FabricGuide>();
  for (const g of guides) {
    for (const key of [normalizeFabricKey(g.slug), normalizeFabricKey(g.name)]) {
      if (!byKey.has(key)) byKey.set(key, g);
    }
  }
  return (value) => (value ? byKey.get(normalizeFabricKey(value)) ?? null : null);
}

/** For the header menu, a client component: matched key → guide slug. */
export function fabricGuideKeys(guides: FabricGuide[]): Record<string, string> {
  const keys: Record<string, string> = {};
  for (const g of guides) {
    for (const key of [normalizeFabricKey(g.slug), normalizeFabricKey(g.name)]) keys[key] ??= g.slug;
  }
  return keys;
}
