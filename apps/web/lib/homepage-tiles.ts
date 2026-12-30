import { serverFetch, serverFetchList, imageUrl, type CategoryItem, type TagItem, type ProductListItem } from './api';
import { getFabricGuides, normalizeFabricKey } from './fabric-guides';
import type { FabricTilesPayload, OccasionTilesPayload, Tile } from '@/app/components/HomepageTiles';

interface TagGroupData { label: string; is_filter: boolean; tags: TagItem[] }

function flatten(cats: CategoryItem[]): CategoryItem[] {
  return cats.flatMap((c) => [c, ...flatten(c.children ?? [])]);
}

/**
 * "Shop by fabric": a tile per fabric guide whose category has live products,
 * in the guides' order, linking to that category's shop page. A guide matches
 * a category by slug or name, as on product pages (normalizeFabricKey).
 */
export async function resolveFabricTiles(payload: FabricTilesPayload): Promise<Tile[]> {
  const [guides, cats] = await Promise.all([
    getFabricGuides(),
    serverFetch<CategoryItem[]>('/api/categories', { revalidate: 300 }).catch(() => [] as CategoryItem[]),
  ]);
  const byKey = new Map<string, CategoryItem>();
  for (const c of flatten(Array.isArray(cats) ? cats : [])) {
    for (const key of [normalizeFabricKey(c.slug), normalizeFabricKey(c.name)]) {
      const had = byKey.get(key);
      if (!had || (c.product_count ?? 0) > (had.product_count ?? 0)) byKey.set(key, c);
    }
  }
  const picked = payload.fabrics?.length ? new Set(payload.fabrics) : null;
  const tiles: Tile[] = [];
  for (const g of guides) {
    if (picked && !picked.has(g.slug)) continue;
    const cat = byKey.get(normalizeFabricKey(g.slug)) ?? byKey.get(normalizeFabricKey(g.name));
    const count = cat?.product_count ?? 0;
    if (!cat || count === 0) continue;
    tiles.push({ key: g.slug, label: g.name, href: `/shop/${cat.slug}`, image: g.image, count });
  }
  return tiles;
}

/**
 * "Shop by occasion": a tile per chosen tag that has live products, linking
 * to the shop filtered by it. A tile without its own picture uses the newest
 * product's photo.
 */
export async function resolveOccasionTiles(payload: OccasionTilesPayload): Promise<Tile[]> {
  const groups = await serverFetch<Record<string, TagGroupData>>('/api/tags', { revalidate: 300 })
    .catch(() => ({} as Record<string, TagGroupData>));
  const byId = new Map<string, { tag: TagItem; group: string }>();
  for (const [group, g] of Object.entries(groups ?? {})) {
    if (!g.is_filter) continue; // the shop only filters by these groups
    for (const tag of g.tags ?? []) byId.set(tag.id, { tag, group });
  }
  const tiles = await Promise.all((payload.tiles ?? []).map(async (t): Promise<Tile | null> => {
    const found = byId.get(t.tag_id);
    const count = found?.tag.product_count ?? 0;
    if (!found || count === 0) return null;
    let image = t.image ? imageUrl(t.image) : undefined;
    if (!image) {
      const { data } = await serverFetchList<ProductListItem>(
        `/api/products?tags=${encodeURIComponent(t.tag_id)}&sort=newest&limit=1`, { revalidate: 300 },
      ).catch(() => ({ data: [] as ProductListItem[] }));
      const path = data[0]?.primary_image?.gcs_path;
      if (path) image = imageUrl(path);
    }
    return {
      key: t.tag_id,
      label: t.label?.trim() || found.tag.value,
      href: `/shop?${new URLSearchParams({ [found.group]: found.tag.value })}`,
      image,
      count,
    };
  }));
  return tiles.filter((t): t is Tile => t !== null);
}
