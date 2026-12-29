/**
 * Leave out shop choices that lead to no products: categories, tags, badges
 * and collections with no live product. The API sends `product_count` with
 * each; one without a count (an older API) is kept rather than hidden.
 *
 * `keep` names choices to show whatever their count: the ones the shopper has
 * selected, so they can still be cleared.
 */

type Counted = { product_count?: number | null };

const hasProducts = (x: Counted) => x.product_count == null || x.product_count > 0;

/** A category stays while it or any subcategory has products (its count
 *  includes its subcategories), or when it is kept. */
export function liveCategories<T extends Counted & { slug: string; children?: T[] }>(
  nodes: T[], keep: ReadonlySet<string> = new Set(),
): T[] {
  return nodes
    .filter((n) => hasProducts(n) || keep.has(n.slug) || liveCategories(n.children ?? [], keep).length > 0)
    .map((n) => (n.children ? { ...n, children: liveCategories(n.children, keep) } : n));
}

/** Each tag group keeps only its tags with products (or kept); groups left
 *  empty drop out. `keep` holds "group:value" strings. */
export function liveTagGroups<G extends { tags: Array<Counted & { value: string }> }>(
  groups: Record<string, G>, keep: ReadonlySet<string> = new Set(),
): Record<string, G> {
  const out: Record<string, G> = {};
  for (const [name, g] of Object.entries(groups ?? {})) {
    const tags = g.tags.filter((t) => hasProducts(t) || keep.has(`${name}:${t.value}`));
    if (tags.length > 0) out[name] = { ...g, tags };
  }
  return out;
}

/** Badges or collections with products (or kept, by name or slug). */
export function liveItems<T extends Counted>(items: T[], keep: (item: T) => boolean = () => false): T[] {
  return items.filter((x) => hasProducts(x) || keep(x));
}

/** The count to show beside a choice, or nothing when it is unknown. */
export function countLabel(x: Counted): string {
  return x.product_count == null ? '' : String(x.product_count);
}
