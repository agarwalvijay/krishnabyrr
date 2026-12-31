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
 * to the shop filtered by it. A tile without its own picture uses a product
 * photo. A product often carries several occasions, so tiles in order take
 * the first photo no tile before them has: the newest products' main photos
 * first, then their second photos, then any other photo of theirs. Only when
 * every photo is taken does a tile repeat one.
 */
export async function resolveOccasionTiles(payload: OccasionTilesPayload): Promise<Tile[]> {
  const groups = await serverFetch<Record<string, TagGroupData>>('/api/tags', { revalidate: 300 })
    .catch(() => ({} as Record<string, TagGroupData>));
  const byId = new Map<string, { tag: TagItem; group: string }>();
  for (const [group, g] of Object.entries(groups ?? {})) {
    if (!g.is_filter) continue; // the shop only filters by these groups
    for (const tag of g.tags ?? []) byId.set(tag.id, { tag, group });
  }

  const shown = (payload.tiles ?? []).flatMap((t) => {
    const found = byId.get(t.tag_id);
    return found && (found.tag.product_count ?? 0) > 0 ? [{ t, found }] : [];
  });

  // Each tile's products, fetched together; the photos are shared out below.
  const products = await Promise.all(shown.map(({ t }) => t.image
    ? Promise.resolve([] as ProductListItem[])
    : serverFetchList<ProductListItem>(
        `/api/products?tags=${encodeURIComponent(t.tag_id)}&sort=newest&limit=12`, { revalidate: 300 },
      ).then((r) => r.data).catch(() => [] as ProductListItem[])));

  // Pictures chosen in the admin are never reused for another tile.
  const used = new Set(shown.flatMap(({ t }) => (t.image ? [t.image] : [])));
  const extra = new Map<string, Promise<string[]>>(); // slug → all its photos

  const tiles: Tile[] = [];
  for (let i = 0; i < shown.length; i++) {
    const { t, found } = shown[i];
    let path: string | undefined = t.image ?? undefined;
    if (!path) {
      const list = products[i];
      const first = [
        ...list.map((p) => p.primary_image?.gcs_path),
        ...list.map((p) => p.second_image?.gcs_path),
      ].filter((x): x is string => !!x);
      path = first.find((x) => !used.has(x));
      if (!path) {
        // Every main and second photo is taken: look at the rest of each
        // product's photos (few products in this tag, or only one).
        for (const p of list.slice(0, 4)) {
          if (!extra.has(p.slug)) {
            extra.set(p.slug, serverFetch<{ images?: Array<{ gcs_path: string }> }>(
              `/api/products/${encodeURIComponent(p.slug)}`, { revalidate: 300 },
            ).then((d) => (d.images ?? []).map((im) => im.gcs_path)).catch(() => []));
          }
          path = (await extra.get(p.slug)!).find((x) => !used.has(x));
          if (path) break;
        }
      }
      path ??= first[0];
    }
    if (path) used.add(path);
    tiles.push({
      key: t.tag_id,
      label: t.label?.trim() || found.tag.value,
      href: `/shop?${new URLSearchParams({ [found.group]: found.tag.value })}`,
      image: path ? imageUrl(path) : undefined,
      count: found.tag.product_count ?? 0,
    });
  }
  return tiles;
}
