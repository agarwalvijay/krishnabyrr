import { serverFetch, type BadgeItem } from '@/lib/api';
import HeaderClient, { type HeaderNavData } from './HeaderClient';
import { liveCategories, liveTagGroups, liveItems } from '@/lib/live-filters';
import { getFabricGuides, fabricGuideKeys } from '@/lib/fabric-guides';

interface CollectionRow {
  id: string;
  name: string;
  slug: string;
  is_nav?: boolean;
  product_count?: number;
}

interface CategoryRow {
  id: string;
  name: string;
  slug: string;
  is_nav?: boolean;
  product_count?: number;
  children?: CategoryRow[];
}

// Recursively drop nodes whose is_nav is explicitly false, and recurse into
// the rest. This keeps the tree shape but trims invisible branches at any depth.
function filterByIsNav(nodes: CategoryRow[]): CategoryRow[] {
  return nodes
    .filter((n) => n.is_nav !== false)
    .map((n) => ({
      ...n,
      children: n.children ? filterByIsNav(n.children) : undefined,
    }));
}

interface TagGroupData {
  label: string;
  is_filter: boolean;
  is_nav: boolean;
  tags: Array<{ id: string; value: string; hex_color: string | null; product_count?: number }>;
}

export default async function Header() {
  const [collections, tagGroups, categories, badgesRaw, guides] = await Promise.all([
    serverFetch<CollectionRow[]>('/api/collections', { revalidate: 300 }).catch(() => []),
    serverFetch<Record<string, TagGroupData>>('/api/tags', { revalidate: 300 }).catch(() => ({})),
    serverFetch<CategoryRow[]>('/api/categories', { revalidate: 300 }).catch(() => []),
    serverFetch<BadgeItem[]>('/api/badges', { revalidate: 300 }).catch(() => []),
    getFabricGuides(),
  ]);

  // is_nav defaults to true server-side, so absent/undefined is treated as opt-in.
  const collectionsList = Array.isArray(collections) ? collections : [];
  const categoriesList  = Array.isArray(categories)  ? categories  : [];

  // Menus leave out choices with no live products: they would lead to an
  // empty page. Each comes back by itself once a product in it goes live.
  const navData: HeaderNavData = {
    collections: liveItems(collectionsList.filter((c) => c.is_nav !== false)),
    tagGroups:   liveTagGroups(tagGroups ?? {}),
    categories:  liveCategories(filterByIsNav(categoriesList)),
    navBadges:   liveItems((Array.isArray(badgesRaw) ? badgesRaw : []).filter(
      (b) => (b as BadgeItem & { is_nav: boolean }).is_nav
    )) as (BadgeItem & { is_nav: boolean })[],
    fabricGuideKeys: fabricGuideKeys(guides),
  };

  return <HeaderClient {...navData} />;
}
